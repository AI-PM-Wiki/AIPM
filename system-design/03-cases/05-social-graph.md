---
tags: [社交网络, 社交图, 好友关系]
description: 为一亿名用户的社交网络设计数据结构，用广度优先搜索查找两人之间的最短路径，讨论好友关系分布在多台服务器上时怎样定位用户、批量查询、缓存搜索结果和缩短搜索时间。
---

本题会直接引用[系统设计主题](../index.md#系统设计主题索引)中的相关小节。各项技术的一般原理、取舍和替代方案，可以在相应的链接中查阅。

## 第一步，明确用例和约束

> 收集需求，界定问题范围。通过提问弄清用例和约束，讨论设计所依据的假设。

这里没有面试官回答问题，我们自行约定以下用例和限制条件。

### 用例

- **用户**搜索某个人，查看自己到对方的最短好友关系路径。
- **服务**具备高可用性。

### 约束和假设

- 流量分布不均。有些搜索很热门，有些只执行一次。
- 单台机器放不下整张图。
- 图中的边没有权重。
- 共有 1 亿名用户，平均每人有 50 位好友。
- 每月搜索好友 10 亿次。

这道题练习用传统组件解决问题，暂不使用 [GraphQL](https://graphql.org/) 等查询语言或 [Neo4j](https://neo4j.com/) 之类的图数据库。

### 估算用量

和面试官确认是否需要用纸笔估算。

- 按每名用户的好友清单计算，1 亿名用户乘以平均每人 50 位好友，共 50 亿条好友关系记录。
- 每秒 400 次搜索请求。

计算时把一个月近似看作 250 万秒。常用的换算关系如下。

| 平均每秒请求数 | 每月请求数 |
| ---: | ---: |
| 1 | 250 万 |
| 40 | 1 亿 |
| 400 | 10 亿 |

## 第二步，提出总体设计

画出包含所有重要组件的架构图。

![用户关系图服务通过定位服务查出用户资料所在的服务器，再读取好友关系](images/social_graph_basic.png){ width="734" height="594" }

## 第三步，设计核心组件

逐一深入讨论核心组件的设计。

### 用户搜索某个人，查看自己到对方的最短路径

和面试官确认需要写多少代码。

如果暂且不考虑数以百万计的用户（顶点）和数十亿条好友关系（边），用普通的广度优先搜索（BFS）就能求出无权图中的最短路径。下面给已有的 `Graph` 类增加两个方法。

```python
from collections import deque


class Graph(Graph):

    def shortest_path(self, source, dest):
        if source is None or dest is None:
            return None
        if source is dest:
            return [source.key]
        prev_node_keys = self._shortest_path(source, dest)
        if prev_node_keys is None:
            return None
        else:
            path_ids = [dest.key]
            prev_node_key = prev_node_keys[dest.key]
            while prev_node_key is not None:
                path_ids.append(prev_node_key)
                prev_node_key = prev_node_keys[prev_node_key]
            return path_ids[::-1]

    def _shortest_path(self, source, dest):
        queue = deque()
        queue.append(source)
        prev_node_keys = {source.key: None}
        source.visit_state = State.visited
        while queue:
            node = queue.popleft()
            if node is dest:
                return prev_node_keys
            prev_node = node
            for adj_node in node.adj_nodes.values():
                if adj_node.visit_state == State.unvisited:
                    queue.append(adj_node)
                    prev_node_keys[adj_node.key] = prev_node.key
                    adj_node.visit_state = State.visited
        return None
```

单台机器放不下所有用户，我们需要把用户数据[分片](../16-database.md#分片)，分布到多台**用户服务器**上，通过**定位服务**查找。

1. **客户端**向充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**发出请求。
2. Web 服务器把请求转给**搜索 API 服务器**。
3. 搜索 API 服务器将请求转给**用户关系图服务**。
4. 用户关系图服务通过定位服务找到存储当前用户信息的用户服务器，取出当前用户的好友列表 `friend_ids`。
5. 以当前用户为起点 `source`，把 `friend_ids` 中的每个 ID 当作一个相邻节点 `adjacent_node` 的 ID，执行广度优先搜索。
6. 每次通过 ID 获取相邻节点时，用户关系图服务都得再次询问定位服务，这个 ID 对应的节点存在哪台用户服务器上。这里有优化的空间。

和面试官确认这部分需要写多少代码。为简明起见，下面省略了错误处理，可以询问是否需要补全。

#### 定位服务

```python
class LookupService(object):

    def __init__(self):
        self.lookup = self._init_lookup()  # 键为 person_id，值为 person_server

    def _init_lookup(self):
        ...

    def lookup_person_server(self, person_id):
        return self.lookup[person_id]
```

#### 用户服务器

```python
class PersonServer(object):

    def __init__(self):
        self.people = {}  # 键为 person_id，值为 person

    def add_person(self, person):
        ...

    def get_people(self, ids):
        results = []
        for id in ids:
            if id in self.people:
                results.append(self.people[id])
        return results
```

#### 用户

```python
class Person(object):

    def __init__(self, id, name, friend_ids):
        self.id = id
        self.name = name
        self.friend_ids = friend_ids
```

#### 用户关系图服务

```python
class UserGraphService(object):

    def __init__(self, lookup_service):
        self.lookup_service = lookup_service

    def person(self, person_id):
        person_server = self.lookup_service.lookup_person_server(person_id)
        return person_server.get_people([person_id])[0]

    def shortest_path(self, source_key, dest_key):
        if source_key is None or dest_key is None:
            return None
        if source_key == dest_key:
            return [source_key]
        prev_node_keys = self._shortest_path(source_key, dest_key)
        if prev_node_keys is None:
            return None
        else:
            # 从 dest_key 开始，逆向遍历路径上的 ID
            path_ids = [dest_key]
            prev_node_key = prev_node_keys[dest_key]
            while prev_node_key is not None:
                path_ids.append(prev_node_key)
                prev_node_key = prev_node_keys[prev_node_key]
            # 把逆向得到的列表翻转过来
            return path_ids[::-1]

    def _shortest_path(self, source_key, dest_key):
        # 通过 ID 获取 Person 对象
        source = self.person(source_key)
        # 更新 BFS 队列
        queue = deque()
        queue.append(source)
        # prev_node_keys 记录从 source_key 到 dest_key 每一步的前驱节点
        prev_node_keys = {source_key: None}
        # 普通 BFS 可以在节点上记录访问状态，这里用 visited_ids 单独记录
        visited_ids = set()
        visited_ids.add(source.id)
        while queue:
            node = queue.popleft()
            if node.id == dest_key:
                return prev_node_keys
            prev_node = node
            for friend_id in node.friend_ids:
                if friend_id not in visited_ids:
                    friend_node = self.person(friend_id)
                    queue.append(friend_node)
                    prev_node_keys[friend_id] = prev_node.id
                    visited_ids.add(friend_id)
        return None
```

#### 查询接口

对外提供 [REST API](../19-communication.md#rest)。

```bash
curl 'https://social.com/api/v1/friend_search?person_id=1234'
```

响应中按路径顺序列出用户。

```json
[
    {
        "person_id": "100",
        "name": "foo",
        "link": "https://social.com/foo"
    },
    {
        "person_id": "53",
        "name": "bar",
        "link": "https://social.com/bar"
    },
    {
        "person_id": "1234",
        "name": "baz",
        "link": "https://social.com/baz"
    }
]
```

内部通信可以采用[远程过程调用（RPC）](../19-communication.md#rpc)。

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![扩展后的社交网络使用负载均衡器分配搜索请求，内存缓存保存常用的用户资料](images/social_graph.png){ width="774" height="1042" }

!!! tip "说明架构是怎样演变的"
    从初始设计讲到最终设计时，别跳过中间的推导。先做基准测试或负载测试，通过性能分析定位瓶颈，比较可选方案和各自的代价，解决瓶颈后重复这个过程。[AWS 上的系统扩展案例](08-scaling-aws.md)演示了如何逐步扩展最初的架构。

讨论初始设计可能遇到哪些瓶颈，以及怎样逐个解决。例如，给多台 Web 服务器加上负载均衡器，能解决什么问题？CDN 呢？主从复制呢？每一步还有哪些选择，需要做什么取舍？

图中加入了一些组件来扩展系统。为了便于阅读，省略了内部负载均衡器。各项选择可以结合[系统设计主题](../index.md#系统设计主题索引)讨论。

- [DNS](../11-dns.md) · [负载均衡器](../13-load-balancer.md) · [水平扩展](../13-load-balancer.md#水平扩展)
- [Web 服务器与反向代理](../14-reverse-proxy.md) · [API 服务器与应用层](../15-application.md) · [缓存](../17-cache.md)
- [一致性模式](../09-consistency.md) · [可用性模式](../10-availability.md)

平均每秒有 400 次读取请求，高峰时更多。可以从 Redis 或 Memcached 等**内存缓存**中读取用户数据，缩短响应时间，减少下游服务收到的请求。对于连续搜索多次的用户和好友众多的用户，这样做尤其有用。按案例采用的[延迟数据](../21-appendix/02-latency.md)，从内存顺序读取 1 MB 约需 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

还可以做以下优化。

- 把完整或部分 BFS 遍历结果放入**内存缓存**，加快后续查询。
- 离线批量计算，把完整或部分 BFS 遍历结果写入 **NoSQL 数据库**，加快后续查询。
- 将同一台用户服务器上的好友查询合并成批次，减少跨机器访问。好友的居住地通常相近，还可以按地理位置对用户服务器上的数据[分片](../16-database.md#分片)。
- 同时执行两次 BFS，一次从起点出发，一次从终点出发，然后合并两条路径。
- 优先从好友较多的人开始搜索，他们更有可能缩短当前用户与目标用户的[间隔度数](https://en.wikipedia.org/wiki/Six_degrees_of_separation)。
- 有些搜索可能耗时很长，可以设置时间上限或跳数上限，达到上限后询问用户是否继续。
- 如果题目允许，可以考虑 [Neo4j](https://neo4j.com/) 等[图数据库](../16-database.md#图数据库)，或 [GraphQL](https://graphql.org/) 等查询语言。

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

译自 Donne Martin 的 [Design the data structures for a social network](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/social_graph/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/social_graph/README-zh-Hans.md)和[配套 Python 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/social_graph/social_graph_snippets.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原始文件以官方页面为准。
