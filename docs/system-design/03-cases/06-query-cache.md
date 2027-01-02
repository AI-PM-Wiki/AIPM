---
tags: [查询缓存, 搜索缓存, 搜索引擎设计]
description: 为搜索引擎设计键值缓存，保存 Web 服务器最近的查询结果，讨论命中与未命中的处理流程、哈希表和双向链表如何配合、何时更新结果，以及如何在多台机器之间分配缓存数据。
---

--8<-- "docs/system-design/03-cases/.shared.inc:scope"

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

--8<-- "docs/system-design/03-cases/.shared.inc:rates"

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

--8<-- "docs/system-design/03-cases/.shared.inc:scale"

--8<-- "docs/system-design/03-cases/.shared.inc:search-design"

### 把内存缓存扩展到多台机器

为了应对大量请求和内存需求，需要水平扩展。**内存缓存**集群有三种主要的数据存放方式。

- **每台机器各自维护缓存**。简单，不过命中率可能很低。
- **每台机器保留一份完整缓存**。简单，不过内存利用率低。
- **把缓存[分片](../16-database.md#分片)，分布到集群的所有机器上**。这种做法更复杂，但可能是最好的选择。可以用 `machine = hash(query)` 判断哪台机器可能缓存了某个查询的结果。这里很可能会用到[一致性哈希](../22-credits.md#正在完善的内容)。

## 进一步讨论

根据题目范围和剩余时间，选择以下话题深入讨论。

--8<-- "docs/system-design/03-cases/.shared.inc:sql"

--8<-- "docs/system-design/03-cases/.shared.inc:discussion"

## 来源说明

译自 Donne Martin 的 [Design a key-value cache to save the results of the most recent web server queries](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/README-zh-Hans.md)和[配套 Python 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/query_cache/query_cache_snippets.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原始文件以官方页面为准。
