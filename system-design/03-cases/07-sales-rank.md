---
tags: [销售排行榜, 商品排行, 畅销商品]
description: 设计 Amazon 商品分类销售排行榜，从交易日志中计算每个类别过去一周的畅销商品，使用两轮 MapReduce 汇总并排序，讨论每小时刷新结果和承受高峰读取流量的方法。
---

本题会直接引用[系统设计主题](../index.md#系统设计主题索引)中的相关小节。各项技术的一般原理、取舍和替代方案，可以在相应的链接中查阅。

## 第一步，明确用例和约束

> 收集需求，界定问题范围。通过提问弄清用例和约束，讨论设计所依据的假设。

这里没有面试官回答问题，我们自行约定以下用例和限制条件。

### 用例

- **服务**按类别计算过去一周最受欢迎的商品。
- **用户**按类别查看过去一周最受欢迎的商品。
- **服务**具备高可用性。

### 本题不涉及的功能

只设计计算销售排名所需的组件，电商网站的其他功能不在讨论范围内。

### 约束和假设

- 流量分布不均。
- 一件商品可以属于多个类别，但所属类别不能变更。
- 类别不分层级，没有 `foo/bar/baz` 这样的子类别。
- 每小时更新一次结果，热门商品可能需要更新得更频繁。
- 共有 1,000 万件商品，1,000 个类别。
- 每月 10 亿笔交易，1,000 亿次读取请求。
- 读取与写入之比为 100∶1。

### 估算用量

和面试官确认是否需要用纸笔估算。

| 每笔交易的字段 | 所占字节数 |
| --- | ---: |
| `created_at` | 5 |
| `product_id` | 8 |
| `category_id` | 4 |
| `seller_id` | 8 |
| `buyer_id` | 8 |
| `quantity` | 4 |
| `total_price` | 5 |
| 合计 | 约 40 |

- 假设大部分交易都是新增记录，只有少量更新。每笔约 40 字节乘以每月 10 亿笔，每月新增 40 GB，三年共 1.44 TB。
- 平均每秒处理 400 笔交易。
- 平均每秒处理 40,000 次读取请求。

计算时把一个月近似看作 250 万秒。常用的换算关系如下。

| 平均每秒请求数 | 每月请求数 |
| ---: | ---: |
| 1 | 250 万 |
| 40 | 1 亿 |
| 400 | 10 亿 |

## 第二步，提出总体设计

画出包含所有重要组件的架构图。

![销售排名服务从对象存储读取交易日志，把排名写入数据库供读取 API 查询](images/sales_rank_basic.png){ width="692" height="864" }

## 第三步，设计核心组件

逐一深入讨论核心组件的设计。

### 服务按类别计算过去一周的畅销商品

可以把**销售 API 服务器**的原始日志文件保存在 Amazon S3 等托管式**对象存储**中，这样就不用自行管理分布式文件系统。

和面试官确认需要写多少代码。假设日志采用以下格式，字段以制表符分隔。

```text
timestamp   product_id  category_id    qty     total_price   seller_id    buyer_id
t1          product1    category1      2       20.00         1            1
t2          product1    category2      2       20.00         2            2
t2          product1    category2      1       10.00         2            3
t3          product2    category1      3        7.00         3            4
t4          product3    category2      7        2.00         4            5
t5          product4    category1      1        5.00         5            6
...
```

**销售排名服务**可以使用 **MapReduce**，以销售 API 服务器的日志文件为输入，把结果写入 **SQL 数据库**的 `sales_rank` 汇总表。这里应当讨论 [SQL 和 NoSQL 各自适合的场景与取舍](../16-database.md#sql-还是-nosql)。

分两轮执行 MapReduce。

1. 把数据转换为 `(category, product_id), sum(quantity)`，统计每个类别中各商品的销量。
2. 执行分布式排序。

```python
class SalesRanker(MRJob):

    def within_past_week(self, timestamp):
        """时间戳在过去一周之内就返回 True，否则返回 False。"""
        ...

    def mapper(self, _, line):
        """逐行解析日志，提取并转换相关记录。

        输出如下键值对。

        (category1, product1), 2
        (category2, product1), 2
        (category2, product1), 1
        (category1, product2), 3
        (category2, product3), 7
        (category1, product4), 1
        """
        timestamp, product_id, category_id, quantity, total_price, seller_id, \
            buyer_id = line.split('\t')
        if self.within_past_week(timestamp):
            yield (category_id, product_id), int(quantity)

    def reducer(self, key, values):
        """把每个键对应的销量相加。

        (category1, product1), 2
        (category2, product1), 3
        (category1, product2), 3
        (category2, product3), 7
        (category1, product4), 1
        """
        yield key, sum(values)

    def mapper_sort(self, key, value):
        """构造排序所需的键。

        将键值对转换为以下形式。

        (category1, 2), product1
        (category2, 3), product1
        (category1, 3), product2
        (category2, 7), product3
        (category1, 1), product4

        MapReduce 在 Shuffle 和 Sort 阶段对键执行分布式排序，得到以下结果。

        (category1, 1), product4
        (category1, 2), product1
        (category1, 3), product2
        (category2, 3), product1
        (category2, 7), product3
        """
        category_id, product_id = key
        quantity = value
        yield (category_id, quantity), product_id

    def reducer_identity(self, key, values):
        for value in values:
            yield key, value

    def steps(self):
        """依次执行两轮 Map 和 Reduce。"""
        return [
            self.mr(mapper=self.mapper,
                    reducer=self.reducer),
            self.mr(mapper=self.mapper_sort,
                    reducer=self.reducer_identity),
        ]
```

排序结果如下，可以将它写入 `sales_rank` 表。

```text
(category1, 1), product4
(category1, 2), product1
(category1, 3), product2
(category2, 3), product1
(category2, 7), product3
```

`sales_rank` 表可以采用以下结构。

```sql
CREATE TABLE sales_rank (
    id int NOT NULL AUTO_INCREMENT,
    category_id int NOT NULL,
    total_sold int NOT NULL,
    product_id int NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY (category_id) REFERENCES Categories(id),
    FOREIGN KEY (product_id) REFERENCES Products(id)
);
```

给 `id`、`category_id` 和 `product_id` 建立[索引](../16-database.md#选择合适的索引)，让查询能在对数时间内完成，省去扫描全表的开销，并让索引数据留在内存中。按案例采用的[延迟数据](../21-appendix/02-latency.md)，从内存顺序读取 1 MB 约需 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

### 用户按类别查看过去一周的畅销商品

1. **客户端**向充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**发出请求。
2. Web 服务器把请求转给**读取 API 服务器**。
3. 读取 API 服务器查询 SQL 数据库的 `sales_rank` 表。

对外提供 [REST API](../19-communication.md#rest)。

```bash
curl 'https://amazon.com/api/v1/popular?category_id=1234'
```

响应按销量从高到低排列。

```json
[
    {
        "id": "100",
        "category_id": "1234",
        "total_sold": "100000",
        "product_id": "50"
    },
    {
        "id": "53",
        "category_id": "1234",
        "total_sold": "90000",
        "product_id": "200"
    },
    {
        "id": "75",
        "category_id": "1234",
        "total_sold": "80000",
        "product_id": "3"
    }
]
```

内部通信可以采用[远程过程调用（RPC）](../19-communication.md#rpc)。

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![销售排名服务结合分析数据库、SQL 副本和内存缓存处理高频查询](images/sales_rank.png){ width="924" height="1376" }

!!! tip "说明架构是怎样演变的"
    从初始设计讲到最终设计时，别跳过中间的推导。先做基准测试或负载测试，通过性能分析定位瓶颈，比较可选方案和各自的代价，解决瓶颈后重复这个过程。[AWS 上的系统扩展案例](08-scaling-aws.md)演示了如何逐步扩展最初的架构。

讨论初始设计可能遇到哪些瓶颈，以及怎样逐个解决。例如，给多台 Web 服务器加上负载均衡器，能解决什么问题？CDN 呢？主从复制呢？每一步还有哪些选择，需要做什么取舍？

图中加入了一些组件来扩展系统。为了便于阅读，省略了内部负载均衡器。各项选择可以结合[系统设计主题](../index.md#系统设计主题索引)讨论。

- [DNS](../11-dns.md) · [CDN](../12-cdn.md) · [负载均衡器](../13-load-balancer.md) · [水平扩展](../13-load-balancer.md#水平扩展)
- [Web 服务器与反向代理](../14-reverse-proxy.md) · [API 服务器与应用层](../15-application.md) · [缓存](../17-cache.md)
- [关系型数据库管理系统](../16-database.md#关系型数据库管理系统) · [SQL 主库故障切换](../10-availability.md#故障切换) · [主从复制](../16-database.md#主从复制)
- [一致性模式](../09-consistency.md) · [可用性模式](../10-availability.md)

**分析数据库**可以采用 Amazon Redshift 或 Google BigQuery 等数据仓库方案。

数据库可以只保留近期数据，其余数据放入数据仓库或**对象存储**。Amazon S3 这样的对象存储足以容纳每月新增的 40 GB 数据。

平均每秒有 40,000 次读取请求，高峰时更多。让**内存缓存**处理热门内容及其销售排名的请求，可以减轻数据库负载，也有助于应对分布不均的流量和突发高峰。由于读取量很大，**SQL 只读副本**可能无法处理全部缓存未命中的请求，需要进一步扩展 SQL 数据库。

平均每秒 400 次写入，高峰时更多，单组 **SQL 主从库**可能也会吃不消。

可以考虑[按功能分库](../16-database.md#按功能分库)、[分片](../16-database.md#分片)、[反规范化](../16-database.md#反规范化)和 [SQL 调优](../16-database.md#sql-调优)，也可以将部分数据迁移到 **NoSQL 数据库**。

## 进一步讨论

根据题目范围和剩余时间，选择以下话题深入讨论。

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

译自 Donne Martin 的 [Design Amazon's sales rank by category feature](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/sales_rank/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/sales_rank/README-zh-Hans.md)和[配套 MapReduce 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/sales_rank/sales_rank_mapreduce.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日。数据和 API 均为题设示例，实际服务以官方页面为准。
