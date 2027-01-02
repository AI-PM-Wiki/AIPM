---
tags: [个人财务管理, Mint.com]
description: 设计个人财务管理服务 Mint.com，连接金融账户、提取交易、自动分类、按月汇总支出并推荐预算，讨论如何处理每月五十亿笔交易和五亿次读取请求。
---

本题会直接引用[系统设计主题](../index.md#系统设计主题索引)中的相关小节。各项技术的一般原理、取舍和替代方案，可以在相应的链接中查阅。

## 第一步，明确用例和约束

> 收集需求，界定问题范围。通过提问弄清用例和约束，讨论设计所依据的假设。

这里没有面试官回答问题，我们自行约定以下用例和限制条件。

### 用例

- **用户**关联金融账户。
- **服务**从账户中提取交易记录。
    - 每天更新一次。
    - 给交易分类。用户可以手动修改类别，系统不自动重新分类。
    - 按类别分析每月的支出。
- **服务**推荐预算。
    - 允许用户手动设置预算。
    - 支出接近或超过预算时发送通知。
- **服务**具备高可用性。

### 本题不涉及的功能

额外的日志记录和数据分析。

### 约束和假设

- 流量分布不均。
- 只为过去 30 天内活跃的用户每天自动更新账户。
- 用户很少添加或移除金融账户。
- 预算通知不必即时送达。
- 共有 1,000 万名用户。
    - 每名用户有 10 个预算类别，共 1 亿个预算项目。例如，住房 1,000 美元，食品 200 美元，汽油 100 美元。
    - 根据商家确定交易类别，共有 5 万家商户。
- 共有 3,000 万个金融账户。
- 每月 50 亿笔交易，5 亿次读取请求。
- 写入与读取之比为 10∶1。用户每天都在交易，但很少有人每天访问网站，因此写入占大多数。

### 估算用量

和面试官确认是否需要用纸笔估算。

| 每笔交易的字段 | 所占字节数 |
| --- | ---: |
| `user_id` | 8 |
| `created_at` | 5 |
| `seller` | 32 |
| `amount` | 5 |
| 合计 | 约 50 |

- 假设大部分交易都是新增记录，只有少量更新。每笔 50 字节乘以每月 50 亿笔，每月新增 250 GB，三年共 9 TB。
- 平均每秒处理 2,000 笔交易。
- 平均每秒处理 200 次读取请求。

计算时把一个月近似看作 250 万秒。常用的换算关系如下。

| 平均每秒请求数 | 每月请求数 |
| ---: | ---: |
| 1 | 250 万 |
| 40 | 1 亿 |
| 400 | 10 亿 |

## 第二步，提出总体设计

画出包含所有重要组件的架构图。

![账户 API 提交交易提取任务，提取服务与分类、预算和通知服务协作](images/mint_basic.png){ width="978" height="912" }

## 第三步，设计核心组件

逐一深入讨论核心组件的设计。

### 用户关联金融账户

可以在[关系型数据库](../16-database.md#关系型数据库管理系统)中保存 1,000 万名用户的信息。这里应当讨论 [SQL 和 NoSQL 各自适合的场景与取舍](../16-database.md#sql-还是-nosql)。

1. **客户端**向充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**发送请求。
2. Web 服务器把请求转给**账户 API 服务器**。
3. 账户 API 服务器把用户刚输入的账户信息写入 **SQL 数据库**的 `accounts` 表。

和面试官确认需要写多少代码。`accounts` 表的结构可以这样设计。

```sql
CREATE TABLE accounts (
    id int NOT NULL AUTO_INCREMENT,
    created_at datetime NOT NULL,
    last_update datetime NOT NULL,
    account_url varchar(255) NOT NULL,
    account_login varchar(32) NOT NULL,
    account_password_hash char(64) NOT NULL,
    user_id int NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);
```

给 `id`、`user_id` 和 `created_at` 建立[索引](../16-database.md#选择合适的索引)，让查询能在对数时间内完成，省去扫描全表的开销，并让索引数据留在内存中。按案例采用的[延迟数据](../21-appendix/02-latency.md)，从内存顺序读取 1 MB 约需 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

对外提供 [REST API](../19-communication.md#rest)。以下是题设中的请求示例。

```bash
curl -X POST --data '{"user_id":"foo","account_url":"bar","account_login":"baz","account_password":"qux"}' \
    https://mint.com/api/v1/account
```

内部通信可以采用[远程过程调用（RPC）](../19-communication.md#rpc)。接下来，服务会从账户提取交易记录。

### 服务从账户提取交易记录

有三种情况需要提取账户信息。

- 用户首次关联账户。
- 用户手动刷新账户。
- 对过去 30 天内活跃的用户，每天自动提取一次。

数据按以下流程传递。

1. **客户端**向 **Web 服务器**发送请求。
2. Web 服务器把请求转给**账户 API 服务器**。
3. 账户 API 服务器把任务放入 [Amazon SQS](https://aws.amazon.com/sqs/) 或 [RabbitMQ](https://www.rabbitmq.com/) 等**队列**。提取交易记录可能耗时较长，适合[通过队列异步处理](../18-async.md)，代价是系统更复杂。
4. **交易提取服务**从队列中取出任务，向金融机构提取指定账户的交易记录，以原始日志文件的形式保存在**对象存储**中。
5. 交易提取服务调用**分类服务**，为每笔交易确定类别。
6. 调用**预算服务**，按类别汇总当月支出。如果支出接近或超过预算，预算服务就通过**通知服务**提醒用户。
7. 将分类后的交易写入 SQL 数据库的 `transactions` 表，将按类别汇总的月度支出写入 `monthly_spending` 表。
8. 通过通知服务告知用户交易记录已处理完毕。通知通过另一个队列异步发送，图中省略了这个队列。

`transactions` 表可以采用以下结构，在 `id`、`user_id` 和 `created_at` 上建立[索引](../16-database.md#选择合适的索引)。

```sql
CREATE TABLE transactions (
    id int NOT NULL AUTO_INCREMENT,
    created_at datetime NOT NULL,
    seller varchar(32) NOT NULL,
    amount decimal NOT NULL,
    user_id int NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);
```

`monthly_spending` 表可以采用以下结构，在 `id` 和 `user_id` 上建立[索引](../16-database.md#选择合适的索引)。

```sql
CREATE TABLE monthly_spending (
    id int NOT NULL AUTO_INCREMENT,
    month_year date NOT NULL,
    category varchar(32),
    amount decimal NOT NULL,
    user_id int NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);
```

#### 分类服务

可以用最常见的商户初始化一个字典，记录商户与类别的对应关系。假设有 5 万家商户，每个条目不到 255 字节，这个字典只需要约 12 MB 内存。

和面试官确认需要写多少代码。

```python
from enum import Enum


class DefaultCategories(Enum):

    HOUSING = 0
    FOOD = 1
    GAS = 2
    SHOPPING = 3
    ...


seller_category_map = {}
seller_category_map['Exxon'] = DefaultCategories.GAS
seller_category_map['Target'] = DefaultCategories.SHOPPING
...
```

对于字典里还没有的商户，可以借助众包，统计用户手动修改的类别。用堆维护每个商户的统计结果，就能在 O(1) 时间内查看用户最常选择的类别。

```python
class Categorizer(object):

    def __init__(self, seller_category_map, seller_category_crowd_overrides_map):
        self.seller_category_map = seller_category_map
        self.seller_category_crowd_overrides_map = \
            seller_category_crowd_overrides_map

    def categorize(self, transaction):
        if transaction.seller in self.seller_category_map:
            return self.seller_category_map[transaction.seller]
        elif transaction.seller in self.seller_category_crowd_overrides_map:
            self.seller_category_map[transaction.seller] = \
                self.seller_category_crowd_overrides_map[transaction.seller].peek_min()
            return self.seller_category_map[transaction.seller]
        return None
```

交易对象的定义如下。

```python
class Transaction(object):

    def __init__(self, created_at, seller, amount):
        self.created_at = created_at
        self.seller = seller
        self.amount = amount
```

### 服务推荐预算

可以从通用预算模板开始，按收入档次为各类别分配金额。这样只需在 `budget_overrides` 表中保存用户手动修改过的预算，省去了存储全部 1 亿个预算项目的开销。

```python
class Budget(object):

    def __init__(self, income):
        self.income = income
        self.categories_to_budget_map = self.create_budget_template()

    def create_budget_template(self):
        return {
            DefaultCategories.HOUSING: self.income * .4,
            DefaultCategories.FOOD: self.income * .2,
            DefaultCategories.GAS: self.income * .1,
            DefaultCategories.SHOPPING: self.income * .2,
            # 其他类别……
        }

    def override_category_budget(self, category, amount):
        self.categories_to_budget_map[category] = amount
```

**预算服务**可以对 `transactions` 表执行 SQL 查询，生成 `monthly_spending` 汇总表。通常一名用户每月有多笔交易，因此汇总表的行数很可能远少于 50 亿。

另一种做法是对原始交易文件运行 **MapReduce** 任务，给每笔交易分类，再按类别汇总月度支出。直接分析文件可以大幅减轻数据库负载。用户修改类别时，可以调用预算服务重新分析。

和面试官确认需要写多少代码。日志文件的字段以制表符分隔。

```text
user_id    timestamp    seller    amount
```

下面的 MapReduce 示例按用户、月份和类别汇总支出。

```python
from decimal import Decimal
from mrjob.job import MRJob


class SpendingByCategory(MRJob):

    def __init__(self, categorizer):
        self.categorizer = categorizer
        self.current_year_month = self.calc_current_year_month()
        ...

    def calc_current_year_month(self):
        """返回当前年份和月份。"""
        ...

    def extract_year_month(self, timestamp):
        """返回时间戳中的年份和月份。"""
        ...

    def handle_budget_notifications(self, key, total):
        """当支出接近或超过预算时，调用通知 API。"""
        ...

    def mapper(self, _, line):
        """逐行解析日志，提取并转换相关记录。

        输入行的形式为
        user_id   timestamp   seller  amount

        通过分类器把商户转换为类别，输出如下键值对。
        (user_id, 2016-01, shopping), 25
        (user_id, 2016-01, shopping), 100
        (user_id, 2016-01, gas), 50
        """
        user_id, timestamp, seller, amount = line.split('\t')
        transaction = Transaction(timestamp, seller, amount)
        category = self.categorizer.categorize(transaction)
        period = self.extract_year_month(timestamp)
        if period == self.current_year_month:
            yield (user_id, period, category), amount

    def reducer(self, key, values):
        """汇总每个键对应的金额。

        (user_id, 2016-01, shopping), 125
        (user_id, 2016-01, gas), 50
        """
        total = sum(Decimal(value) for value in values)
        self.handle_budget_notifications(key, total)
        yield key, str(total)
```

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![扩展后的 Mint 增加读取 API、内存缓存、数据库副本和异步处理队列](images/mint.png){ width="1308" height="1332" }

!!! tip "说明架构是怎样演变的"
    从初始设计讲到最终设计时，别跳过中间的推导。先做基准测试或负载测试，通过性能分析定位瓶颈，比较可选方案和各自的代价，解决瓶颈后重复这个过程。[AWS 上的系统扩展案例](08-scaling-aws.md)演示了如何逐步扩展最初的架构。

讨论初始设计可能遇到哪些瓶颈，以及怎样逐个解决。例如，给多台 Web 服务器加上负载均衡器，能解决什么问题？CDN 呢？主从复制呢？每一步还有哪些选择，需要做什么取舍？

图中加入了一些组件来扩展系统。为了便于阅读，省略了内部负载均衡器。各项选择可以结合[系统设计主题](../index.md#系统设计主题索引)讨论。

- [DNS](../11-dns.md) · [CDN](../12-cdn.md) · [负载均衡器](../13-load-balancer.md) · [水平扩展](../13-load-balancer.md#水平扩展)
- [Web 服务器与反向代理](../14-reverse-proxy.md) · [API 服务器与应用层](../15-application.md) · [缓存](../17-cache.md)
- [关系型数据库管理系统](../16-database.md#关系型数据库管理系统) · [SQL 主库故障切换](../10-availability.md#故障切换) · [主从复制](../16-database.md#主从复制)
- [一致性模式](../09-consistency.md) · [可用性模式](../10-availability.md)

- [异步处理](../18-async.md)

### 用户查看汇总信息和交易记录

增加一个用例。可以把用户会话、分门别类的汇总数据和近期交易记录放入 Redis 或 Memcached 等**内存缓存**。

1. **客户端**向 **Web 服务器**发出读取请求。
2. Web 服务器将请求转给**读取 API 服务器**。静态内容可以由 S3 等**对象存储**提供，并缓存在 **CDN** 上。
3. 读取 API 服务器检查内存缓存。如果请求的网址命中缓存，就直接返回缓存的内容。
4. 如果未命中，且 SQL 数据库中有这个网址对应的内容，就取出内容，更新内存缓存。

这就是[旁路缓存](../17-cache.md#旁路缓存)。其他方案及其取舍参见[何时更新缓存](../17-cache.md#何时更新缓存)。

### 存储与读写负载

可以用 Amazon Redshift 或 Google BigQuery 等数据仓库建立独立的**分析数据库**，将 `monthly_spending` 汇总表放在那里。

数据库中的 `transactions` 表可以只保留一个月的记录，其余数据放入数据仓库或对象存储。Amazon S3 这样的对象存储足以容纳每月新增的 250 GB 数据。

平均每秒有 200 次读取请求，高峰时更多。让内存缓存处理热门内容的请求，既能减轻数据库负载，也有助于应对分布不均的流量和突发高峰。只要复制写入操作没有耗尽资源，**SQL 只读副本**应该能处理缓存未命中的请求。

平均每秒写入 2,000 笔交易，高峰时更多。单组 **SQL 主从库**可能难以承受，可以进一步考虑[按功能分库](../16-database.md#按功能分库)、[分片](../16-database.md#分片)、[反规范化](../16-database.md#反规范化)和 [SQL 调优](../16-database.md#sql-调优)，也可以将部分数据迁移到 **NoSQL 数据库**。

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

译自 Donne Martin 的 [Design Mint.com](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/mint/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/mint/README-zh-Hans.md)。原仓库附有[分类与预算代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/mint/mint_snippets.py)和 [MapReduce 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/mint/mint_mapreduce.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日。账户、数据和 API 均为题设示例，实际服务以官方页面为准。
