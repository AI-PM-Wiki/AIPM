---
description: 缓存能缩短页面加载时间，减轻服务器和数据库的负担。从客户端到应用层，了解哪些位置可以缓存数据、应该缓存查询结果还是对象，以及旁路缓存、直写、回写和提前刷新的工作方式。
---

缓存可以加快页面加载，减轻服务器和数据库的负担。收到请求时，分发器会查看以前是否处理过同样的请求。如果能找到之前的结果，就直接返回，省去重复执行的开销。

![分发器先检查缓存，命中时直接返回结果，未命中时再交由后端处理](images/cache.png){ width="1032" height="596" }

图源为[可扩展系统的设计模式](http://horicky.blogspot.com/2010/10/scalable-system-design-patterns.html)。

数据库各个分区承受的读写负载越均匀，通常表现越好。热门数据会让请求集中到少数分区，形成瓶颈。在数据库前面加一层缓存，可以缓解负载不均和流量突增带来的压力。

## 客户端缓存

缓存可以放在客户端的操作系统或浏览器里，也可以放在[服务器端](14-reverse-proxy.md)，还可以单独设置缓存层。

## CDN 缓存

[内容分发网络（CDN）](12-cdn.md)也是一种缓存。

## Web 服务器缓存

[反向代理](14-reverse-proxy.md)和 [Varnish](https://www.varnish-cache.org/) 等缓存可以直接提供静态或动态内容。Web 服务器也可以缓存请求对应的结果，无须联系应用服务器就能返回响应。

## 数据库缓存

数据库的默认配置通常已经包含某种缓存，针对通用场景做了优化。根据实际访问模式调整这些设置，可以进一步提高性能。

## 应用缓存

Memcached、Redis 等内存缓存是放在应用程序与数据存储之间的[键值存储](16-database.md#键值存储)。数据保存在内存里，访问速度通常远高于把数据存在磁盘上的数据库。内存容量比磁盘小得多，需要通过[缓存淘汰算法](https://en.wikipedia.org/wiki/Cache_algorithms)保留常用数据，移除很少访问的数据。常见做法是淘汰[最近最少使用（LRU）](https://en.wikipedia.org/wiki/Cache_replacement_policies#Least_recently_used_(LRU))的记录。

Redis 还提供可选的持久化功能，并且内置了有序集合、列表等数据结构。

数据可以按不同的粒度缓存，包括单行记录、查询结果、组装好且可序列化的对象，乃至渲染完成的 HTML。大体上可以分为**缓存查询结果**和**缓存对象**两类。

通常应尽量避免使用基于文件的缓存，因为它会给复制服务器实例和自动扩缩容带来困难。

## 缓存查询结果

每次查询数据库时，可以把查询语句的哈希值作为键，将查询结果存进缓存。麻烦在于怎样让过时的结果失效。

- 查询很复杂时，很难确定该删除哪条缓存记录。
- 哪怕只修改了表中的一个单元格，也要找出并删除所有可能包含它的查询结果。

## 缓存对象

像在应用代码里一样，把数据看作对象。由应用程序把从数据库读到的数据组装成类实例或其他数据结构。

- 底层数据改变时，从缓存中删除相应的对象。
- 可以采用[异步处理](18-async.md)，由工作进程利用缓存中的最新对象组装其他对象。

适合缓存的内容包括用户会话、渲染完成的网页、动态消息流和用户关系图数据。

## 何时更新缓存

缓存只能容纳有限的数据，需要根据使用场景选择更新策略。

### 旁路缓存

![旁路缓存中，应用先查缓存，未命中时从数据库读取并把结果写入缓存](images/cache_aside.png){ width="1290" height="494" }

图源为[从缓存到内存数据网格](http://www.slideshare.net/tmatyashovsky/from-cache-to-in-memory-data-grid-introduction-to-hazelcast)。

使用旁路缓存（Cache-aside）时，应用负责读写底层存储，缓存与存储之间没有直接交互。缓存未命中时，应用按以下步骤处理请求。

1. 查询缓存，发现没有所需记录。
2. 从数据库读出记录。
3. 将记录加入缓存。
4. 把记录返回给调用方。

```python
def get_user(self, user_id):
    user = cache.get("user.{0}", user_id)
    if user is None:
        user = db.query("SELECT * FROM users WHERE user_id = {0}", user_id)
        if user is not None:
            key = "user.{0}".format(user_id)
            cache.set(key, json.dumps(user))
    return user
```

[Memcached](https://memcached.org/) 常采用这种方式。记录一旦进入缓存，后续读取就很快。旁路缓存也叫延迟加载，只有请求过的数据才会进入缓存，没人访问的数据不会占用空间。

#### 旁路缓存的局限

- 每次未命中都要经历查缓存、读数据库、写缓存三次往返，延迟可能很明显。
- 数据库更新后，缓存里的数据可能过时。可以设置生存时间（TTL），让缓存到期后重新加载，也可以采用[直写](#直写)。
- 节点故障后，替换上来的新节点缓存为空，延迟会暂时增加。

### 直写

![直写模式下，缓存同步完成对底层存储的写入后再返回](images/write_through.png){ width="514" height="728" }

图源为[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)。

直写（Write-through）把缓存当作应用读写数据的主要入口，由缓存负责与数据库交互。

1. 应用向缓存中新增或更新记录。
2. 缓存同步地将记录写入底层存储。
3. 写入完成后返回。

应用调用示例

```python
set_user(12345, {"foo": "bar"})
```

缓存层的示意代码

```python
def set_user(user_id, values):
    user = db.query("UPDATE Users WHERE id = {0}", user_id, values)
    cache.set(user_id, user)
```

同步写入使整个更新过程较慢，但刚写入的数据很快就能读到，缓存里也有最新值。与等待查询结果相比，用户通常更能接受更新数据时多等一会儿。

#### 直写的局限

- 故障替换或扩容产生的新节点，要等数据库中的记录更新后才会缓存它。配合[旁路缓存](#旁路缓存)可以缓解这个问题。
- 写入的很多数据可能从未被读取。设置 TTL 可以减少这类数据占用的空间。

### 回写

![回写模式下，应用更新缓存后即可返回，数据随后异步写入数据库](images/write_back.png){ width="786" height="728" }

图源为[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)。

采用回写（Write-behind，也称 Write-back）时，应用先在缓存中新增或更新记录，再异步写入底层存储，以提高写入性能。

#### 回写的局限

- 数据写入底层存储之前，如果缓存发生故障，就可能丢失数据。
- 实现回写比实现旁路缓存或直写更复杂。

### 提前刷新

![缓存中的热门记录即将到期时，系统提前从数据源获取最新值](images/refresh_ahead.png){ width="1290" height="296" }

图源为[从缓存到内存数据网格](http://www.slideshare.net/tmatyashovsky/from-cache-to-in-memory-data-grid-introduction-to-hazelcast)。

可以把缓存配置为在记录到期前，自动刷新近期访问过的记录，这就是提前刷新（Refresh-ahead）。

如果能准确预测接下来会用到哪些数据，提前刷新可以比等到读取时再加载（Read-through）获得更低的延迟。

#### 提前刷新的局限

如果预测不准，提前刷新反而会降低性能。

## 使用缓存的代价

- 需要通过[缓存失效机制](https://en.wikipedia.org/wiki/Cache_algorithms)，让缓存与数据库等权威数据源保持一致。
- 缓存失效本身就很难处理，确定何时更新缓存又增加了一层复杂性。
- 接入 Redis 或 Memcached 等系统需要修改应用程序。

## 延伸阅读

- [从缓存到内存数据网格](http://www.slideshare.net/tmatyashovsky/from-cache-to-in-memory-data-grid-introduction-to-hazelcast)
- [可扩展系统的设计模式](http://horicky.blogspot.com/2010/10/scalable-system-design-patterns.html)
- [可扩展系统架构入门](http://lethain.com/introduction-to-architecting-systems-for-scale/)
- [可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)
- [可扩展性与缓存](https://web.archive.org/web/20230126233752/https://www.lecloud.net/post/9246290032/scalability-for-dummies-part-3-cache)
- [AWS ElastiCache 缓存策略](http://docs.aws.amazon.com/AmazonElastiCache/latest/UserGuide/Strategies.html)
- [维基百科的缓存条目](https://en.wikipedia.org/wiki/Cache_(computing))

## 来源说明

译自 Donne Martin 的 [Cache](https://github.com/donnemartin/system-design-primer/blob/master/README.md#cache)，参见[译者与许可](22-credits.md)。代码沿用原文的缓存与数据库接口示意。查阅于 2027 年 1 月 2 日，具体 API 以官方页面为准。
