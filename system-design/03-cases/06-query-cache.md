---
tags: [查询缓存, 搜索缓存, 搜索引擎设计]
description: 为搜索引擎设计键值缓存，保存 Web 服务器最近的查询结果，讨论命中与未命中的处理流程、哈希表和双向链表如何配合、何时更新结果，以及如何在多台机器之间分配缓存数据。
---

本题会直接引用[系统设计主题](../index.md#系统设计主题索引)中的相关小节。各项技术的一般原理、取舍和替代方案，可以在相应的链接中查阅。

## 第一步，明确用例和约束

> 收集需求，界定问题范围。通过提问弄清用例和约束，讨论设计所依据的假设。

这里没有面试官回答问题，我们自行约定以下用例和限制条件。

### 用例

- **用户**发起搜索，命中缓存。
- **用户**发起搜索，未命中缓存。
- **服务**具备高可用性。

### 约束和假设

- 流量分布不均。热门查询几乎总能命中缓存，需要决定何时让结果过期或刷新。
- 从缓存返回结果时，查找速度要快。
- 机器之间的通信延迟低。
- 缓存的内存有限，却要容纳数百万条查询。需要决定保留哪些、移除哪些。
- 共有 1,000 万名用户，每月查询 100 亿次。

### 估算用量

和面试官确认是否需要用纸笔估算。

缓存维护一份有序的键值对列表，键是查询，值是查询结果。

| 字段 | 所占字节数 |
| --- | ---: |
| 查询 `query` | 50 |
| 标题 `title` | 20 |
| 摘要 `snippet` | 200 |
| 合计 | 270 |

- 如果每月的 100 亿次查询都不相同，而且全部保存，每次 270 字节，每月就需要 2.7 TB 缓存空间。由于内存有限，得决定怎样让缓存内容过期。
- 每秒 4,000 次请求。

计算时把一个月近似看作 250 万秒。常用的换算关系如下。

| 平均每秒请求数 | 每月请求数 |
| ---: | ---: |
| 1 | 250 万 |
| 40 | 1 亿 |
| 400 | 10 亿 |

## 第二步，提出总体设计

画出包含所有重要组件的架构图。

![查询 API 从内存缓存读取结果，未命中时再查询倒排索引服务和文档服务](images/query_cache_basic.png){ width="490" height="812" }

## 第三步，设计核心组件

逐一深入讨论核心组件的设计。

### 用户发起搜索，命中或未命中缓存

热门查询可以从 Redis 或 Memcached 等**内存缓存**返回结果，缩短读取延迟，防止**倒排索引服务**和**文档服务**过载。按本题采用的[延迟数据](../21-appendix/02-latency.md)，从内存顺序读取 1 MB 约需 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

缓存的容量有限，因此采用[最近最少使用（LRU）](../04-objects/02-lru-cache.md)策略，淘汰最久没有访问的条目。

1. **客户端**向充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**发送请求。
2. Web 服务器把请求转给**查询 API 服务器**。
3. 查询 API 服务器解析查询，去除标记，把文本划分为词项，纠正拼写错误，统一大小写，并将查询转换为布尔表达式。
4. 查询 API 服务器在内存缓存中查找匹配的内容。
    - **命中时**，内存缓存把该条目移到 LRU 链表的头部，返回缓存的内容。
    - **未命中时**，查询 API 服务器通过倒排索引服务查找匹配的文档。倒排索引服务排序后返回排名靠前的文档。查询 API 服务器再通过文档服务取得标题和摘要，写入内存缓存，把新条目放在 LRU 链表的头部。

#### 缓存实现

可以用双向链表维护访问顺序。新条目加在链表头部，待淘汰的条目从尾部移除。借助哈希表可以快速找到链表中的各个节点。另见 [LRU 缓存的参考解答](../04-objects/02-lru-cache.md#参考解答)。

和面试官确认需要写多少代码。

**查询 API 服务器**

```python
class QueryApi(object):

    def __init__(self, memory_cache, reverse_index_service):
        self.memory_cache = memory_cache
        self.reverse_index_service = reverse_index_service

    def parse_query(self, query):
        """去除标记，分词，纠正拼写错误，统一大小写，
        将查询转换为布尔表达式。
        """
        ...

    def process_query(self, query):
        query = self.parse_query(query)
        results = self.memory_cache.get(query)
        if results is None:
            results = self.reverse_index_service.process_search(query)
            self.memory_cache.set(results, query)
        return results
```

**节点**

```python
class Node(object):

    def __init__(self, query, results):
        self.query = query
        self.results = results
```

**链表**

```python
class LinkedList(object):

    def __init__(self):
        self.head = None
        self.tail = None

    def move_to_front(self, node):
        ...

    def append_to_front(self, node):
        ...

    def remove_from_tail(self):
        ...
```

**缓存**

```python
class Cache(object):

    def __init__(self, MAX_SIZE):
        self.MAX_SIZE = MAX_SIZE
        self.size = 0
        self.lookup = {}  # 键为查询，值为链表节点
        self.linked_list = LinkedList()

    def get(self, query):
        """从缓存取出查询结果。

        每次访问节点，都把它移到 LRU 链表的头部。
        """
        node = self.lookup.get(query)
        if node is None:
            return None
        self.linked_list.move_to_front(node)
        return node.results

    def set(self, results, query):
        """把给定查询的结果写入缓存。

        更新已有条目时，把它移到 LRU 链表的头部。
        如果需要新增条目且缓存已满，就先移除最久未使用的条目。
        """
        node = self.lookup.get(query)
        if node is not None:
            # 缓存中已有这个键，更新它的值
            node.results = results
            self.linked_list.move_to_front(node)
        else:
            # 缓存中还没有这个键
            if self.size == self.MAX_SIZE:
                # 从链表和查找表中移除最久未使用的条目
                self.lookup.pop(self.linked_list.tail.query)
                self.linked_list.remove_from_tail()
            else:
                self.size += 1
            # 加入新的键值对
            new_node = Node(query, results)
            self.linked_list.append_to_front(new_node)
            self.lookup[query] = new_node
```

#### 何时更新缓存

以下情况需要更新缓存。

- 网页内容发生变化。
- 网页被移除，或有新网页加入。
- 网页的排名发生变化。

最直接的办法是为每个条目设置一个最长保留时间，到期后更新。这个时间通常叫作生存时间（TTL）。

上面的查询流程采用[旁路缓存](../17-cache.md#旁路缓存)。其他方案及其取舍参见[何时更新缓存](../17-cache.md#何时更新缓存)。

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![多台 Web 服务器和查询 API 服务器通过内存缓存集群处理查询](images/query_cache.png){ width="542" height="1096" }

!!! tip "说明架构是怎样演变的"
    从初始设计讲到最终设计时，别跳过中间的推导。先做基准测试或负载测试，通过性能分析定位瓶颈，比较可选方案和各自的代价，解决瓶颈后重复这个过程。[AWS 上的系统扩展案例](08-scaling-aws.md)演示了如何逐步扩展最初的架构。

讨论初始设计可能遇到哪些瓶颈，以及怎样逐个解决。例如，给多台 Web 服务器加上负载均衡器，能解决什么问题？CDN 呢？主从复制呢？每一步还有哪些选择，需要做什么取舍？

图中加入了一些组件来扩展系统。为了便于阅读，省略了内部负载均衡器。各项选择可以结合[系统设计主题](../index.md#系统设计主题索引)讨论。

- [DNS](../11-dns.md) · [负载均衡器](../13-load-balancer.md) · [水平扩展](../13-load-balancer.md#水平扩展)
- [Web 服务器与反向代理](../14-reverse-proxy.md) · [API 服务器与应用层](../15-application.md) · [缓存](../17-cache.md)
- [一致性模式](../09-consistency.md) · [可用性模式](../10-availability.md)

### 把内存缓存扩展到多台机器

为了应对大量请求和内存需求，需要水平扩展。**内存缓存**集群有三种主要的数据存放方式。

- **每台机器各自维护缓存**。简单，不过命中率可能很低。
- **每台机器保留一份完整缓存**。简单，不过内存利用率低。
- **把缓存[分片](../16-database.md#分片)，分布到集群的所有机器上**。这种做法更复杂，但可能是最好的选择。可以用 `machine = hash(query)` 判断哪台机器可能缓存了某个查询的结果。这里很可能会用到[一致性哈希](../22-credits.md#正在完善的内容)。

## 进一步讨论

根据题目范围和剩余时间，选择以下话题深入讨论。

### 扩展 SQL 数据库

- [只读副本](../16-database.md#主从复制)
- [按功能分库](../16-database.md#按功能分库)
- [分片](../16-database.md#分片)
- [反规范化](../16-database.md#反规范化)
- [SQL 调优](../16-database.md#sql-调优)

### NoSQL

- [键值存储](../16-database.md#键值存储)
- [文档存储](../16-database.md#文档存储)
- [宽列存储](../16-database.md#宽列存储)
- [图数据库](../16-database.md#图数据库)
- [SQL 还是 NoSQL](../16-database.md#sql-还是-nosql)

### 缓存

- **缓存放在哪里？** [客户端](../17-cache.md#客户端缓存)、[CDN](../17-cache.md#cdn-缓存)、[Web 服务器](../17-cache.md#web-服务器缓存)、[数据库](../17-cache.md#数据库缓存)或[应用层](../17-cache.md#应用缓存)。
- **缓存什么？** [查询结果](../17-cache.md#缓存查询结果)或[对象](../17-cache.md#缓存对象)。
- **何时更新缓存？** 比较[旁路缓存](../17-cache.md#旁路缓存)、[直写](../17-cache.md#直写)、[回写](../17-cache.md#回写)和[提前刷新](../17-cache.md#提前刷新)。

### 异步处理与微服务

- [消息队列](../18-async.md#消息队列)
- [任务队列](../18-async.md#任务队列)
- [背压](../18-async.md#背压)
- [微服务](../15-application.md#微服务)

### 通信

和客户端通信时使用[遵循 REST 的 HTTP API](../19-communication.md#rest)，内部通信使用 [RPC](../19-communication.md#rpc)，各有什么得失？服务之间又怎样[发现彼此](../15-application.md#服务发现)？

### 安全

参阅[安全基础](../20-security.md#安全基础)。

### 延迟数据

参阅[每个程序员都应该知道的延迟数据](../21-appendix/02-latency.md)。

### 持续改进

持续进行基准测试和监控，发现新的瓶颈就着手解决。系统就是这样一步步扩展起来的。

## 来源说明

译自 Donne Martin 的 [Design a key-value cache to save the results of the most recent web server queries](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/README-zh-Hans.md)和[配套 Python 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/query_cache_snippets.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原始文件以官方页面为准。
