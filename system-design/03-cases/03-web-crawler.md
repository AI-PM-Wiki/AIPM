---
tags: [网络爬虫, 网页抓取]
description: 设计一个定期抓取十亿个网址、每月处理一千亿次搜索的网络爬虫，讨论抓取优先级、网址和内容去重、更新频率、倒排索引、文档摘要，以及如何加快热门查询。
---

本题会直接引用[系统设计主题](../index.md#系统设计主题索引)中的相关小节。各项技术的一般原理、取舍和替代方案，可以在相应的链接中查阅。

## 第一步，明确用例和约束

> 收集需求，界定问题范围。通过提问弄清用例和约束，讨论设计所依据的假设。

这里没有面试官回答问题，我们自行约定以下用例和限制条件。

### 用例

- **服务**抓取清单中的网址。
    - 建立倒排索引，从每个词可以查到包含它的网页。
    - 为每个网页生成标题和摘要。它们是静态的，不随搜索词变化。
- **用户**输入搜索词，看到相关网页列表，以及爬虫生成的标题和摘要。这个用例只需要说明主要组件和交互过程。
- **服务**具备高可用性。

### 本题不涉及的功能

- 搜索行为分析。
- 个性化搜索结果。
- 网页排名算法 PageRank。

### 约束和假设

- 流量分布不均。有的搜索非常热门，有的只出现一次。
- 只支持匿名用户。
- 系统需要迅速返回搜索结果。
- 网页之间的链接可能形成环，爬虫需要防止无限循环。
- 共有 10 亿个链接需要抓取。
    - 定期重新抓取网页，保持内容更新。平均每周一次，热门网站更频繁，合计每月抓取 40 亿次。
    - 每页平均占用 500 KB 存储空间。为方便估算，更新一页与新增一页按相同的用量计算。
- 每月搜索 1,000 亿次。

这道题练习用传统组件搭建系统，因此不直接采用 [Solr](https://lucene.apache.org/solr/) 或 [Nutch](https://nutch.apache.org/) 等现成系统。

### 估算用量

和面试官确认是否需要用纸笔估算。

- 每月存储 2 PB 网页内容，计算方法是每页 500 KB 乘以每月抓取的 40 亿个链接。三年共 72 PB。
- 每秒 1,600 次写入请求。
- 每秒 40,000 次搜索请求。

计算时把一个月近似看作 250 万秒。常用的换算关系如下。

| 平均每秒请求数 | 每月请求数 |
| ---: | ---: |
| 1 | 250 万 |
| 40 | 1 亿 |
| 400 | 10 亿 |

## 第二步，提出总体设计

画出包含所有重要组件的架构图。

![爬虫服务把任务交给倒排索引服务和文档服务，查询 API 利用两者返回搜索结果](images/web_crawler_basic.png){ width="1014" height="912" }

## 第三步，设计核心组件

逐一深入讨论核心组件的设计。

### 服务抓取一组网址

假设已经有一份待抓取清单 `links_to_crawl`，起初按网站的整体受欢迎程度排序。如果这个假设不成立，可以从 [Yahoo](https://www.yahoo.com/)、[DMOZ](http://www.dmoz.org/) 等拥有大量外部链接的热门网站开始抓取。

用 `crawled_links` 表存储已处理的链接和相应的网页指纹。可以把 `links_to_crawl` 和 `crawled_links` 放在键值型 **NoSQL 数据库**中。对于需要排序的 `links_to_crawl`，可以用 [Redis](https://redis.io/) 的有序集合维护链接排名。这里应当讨论 [SQL 和 NoSQL 各自适合的场景与取舍](../16-database.md#sql-还是-nosql)。

**爬虫服务**循环执行以下操作。

1. 从待抓取清单中取出优先级最高的网页链接。
2. 检查 NoSQL 数据库的 `crawled_links` 中是否有指纹相近的网页。
    - 如果有，降低这个链接的优先级，继续下一轮。这样能防止爬虫反复沿着环路抓取。
    - 否则，抓取网页，执行后续步骤。
3. 向**倒排索引服务**的队列提交任务，建立[倒排索引](https://en.wikipedia.org/wiki/Search_engine_indexing)。
4. 向**文档服务**的队列提交任务，生成静态标题和摘要。
5. 计算网页指纹。
6. 从 NoSQL 数据库的 `links_to_crawl` 中移除这个链接，把链接和指纹写入 `crawled_links`。

和面试官确认需要写多少代码。

爬虫服务通过 `PagesDataStore` 封装对 NoSQL 数据库的操作。

```python
class PagesDataStore(object):

    def __init__(self, db):
        self.db = db
        ...

    def add_link_to_crawl(self, url):
        """把给定链接加入 links_to_crawl。"""
        ...

    def remove_link_to_crawl(self, url):
        """从 links_to_crawl 中移除给定链接。"""
        ...

    def reduce_priority_link_to_crawl(self, url):
        """降低 links_to_crawl 中某个链接的优先级，防止循环。"""
        ...

    def extract_max_priority_page(self):
        """返回 links_to_crawl 中优先级最高的链接。"""
        ...

    def insert_crawled_link(self, url, signature):
        """把给定链接和指纹加入 crawled_links。"""
        ...

    def crawled_similar(self, signature):
        """判断是否已经抓取过与给定指纹匹配的网页。"""
        ...
```

`Page` 封装网页的网址、内容、子链接和指纹。

```python
class Page(object):

    def __init__(self, url, contents, child_urls, signature):
        self.url = url
        self.contents = contents
        self.child_urls = child_urls
        self.signature = signature
```

`Crawler` 是爬虫服务的主类，组合使用 `Page` 和 `PagesDataStore`。

```python
class Crawler(object):

    def __init__(self, data_store, reverse_index_queue, doc_index_queue):
        self.data_store = data_store
        self.reverse_index_queue = reverse_index_queue
        self.doc_index_queue = doc_index_queue

    def create_signature(self, page):
        """根据网址和内容生成指纹。"""
        ...

    def crawl_page(self, page):
        for url in page.child_urls:
            self.data_store.add_link_to_crawl(url)
        page.signature = self.create_signature(page)
        self.data_store.remove_link_to_crawl(page.url)
        self.data_store.insert_crawled_link(page.url, page.signature)

    def crawl(self):
        while True:
            page = self.data_store.extract_max_priority_page()
            if page is None:
                break
            if self.data_store.crawled_similar(page.signature):
                self.data_store.reduce_priority_link_to_crawl(page.url)
            else:
                self.crawl_page(page)
```

### 处理重复内容

网页链接形成的图中可能存在环，需要防止爬虫无限循环。和面试官确认这部分需要写多少代码。

先处理重复的网址。

- 对较短的清单，可以用 `sort | uniq` 这样的命令。
- 要抓取 10 亿个链接，可以用 **MapReduce**，只输出出现次数为 1 的条目。

```python
class RemoveDuplicateUrls(MRJob):

    def mapper(self, _, line):
        yield line, 1

    def reducer(self, key, values):
        total = sum(values)
        if total == 1:
            yield key, total
```

判断网页内容是否重复更复杂。可以分别根据两个网页的内容生成指纹，再比较指纹的相似程度。可选算法有 [Jaccard 指数](https://en.wikipedia.org/wiki/Jaccard_index)和[余弦相似度](https://en.wikipedia.org/wiki/Cosine_similarity)。

### 决定何时更新抓取结果

为了保持内容更新，需要定期重新抓取网页。可以在抓取结果中设置 `timestamp` 字段，记录上次抓取的时间。默认每隔一段时间，例如一周，重新抓取所有网页。对于更新频繁或更受欢迎的网站，可以缩短间隔。

虽然这里不深入讨论分析方法，但可以通过数据挖掘估计一个网页平均多久更新一次，据此决定重新抓取的频率。

还可以支持 `robots.txt`，让网站管理员控制抓取频率。

### 用户搜索并查看相关网页的标题和摘要

1. **客户端**向充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**发送请求。
2. Web 服务器把请求转给**查询 API 服务器**。
3. 查询 API 服务器解析查询，去除标记，把文本划分为词项，纠正拼写错误，统一大小写，并将查询转换为布尔表达式。
4. 查询 API 服务器通过**倒排索引服务**查找匹配的文档。倒排索引服务对结果排序，返回排名靠前的文档。
5. 查询 API 服务器通过**文档服务**返回标题和摘要。

对外提供 [REST API](../19-communication.md#rest)。

```bash
curl 'https://search.com/api/v1/search?query=hello+world'
```

响应示例如下。

```json
[
    {
        "title": "foo 的标题",
        "snippet": "foo 的摘要",
        "link": "https://foo.com"
    },
    {
        "title": "bar 的标题",
        "snippet": "bar 的摘要",
        "link": "https://bar.com"
    },
    {
        "title": "baz 的标题",
        "snippet": "baz 的摘要",
        "link": "https://baz.com"
    }
]
```

内部通信可以采用[远程过程调用（RPC）](../19-communication.md#rpc)。

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![扩展后的搜索架构以负载均衡器分配查询流量，内存缓存复用搜索结果](images/web_crawler.png){ width="1078" height="1304" }

!!! tip "说明架构是怎样演变的"
    从初始设计讲到最终设计时，别跳过中间的推导。先做基准测试或负载测试，通过性能分析定位瓶颈，比较可选方案和各自的代价，解决瓶颈后重复这个过程。[AWS 上的系统扩展案例](08-scaling-aws.md)演示了如何逐步扩展最初的架构。

讨论初始设计可能遇到哪些瓶颈，以及怎样逐个解决。例如，给多台 Web 服务器加上负载均衡器，能解决什么问题？CDN 呢？主从复制呢？每一步还有哪些选择，需要做什么取舍？

图中加入了一些组件来扩展系统。为了便于阅读，省略了内部负载均衡器。各项选择可以结合[系统设计主题](../index.md#系统设计主题索引)讨论。

- [DNS](../11-dns.md) · [负载均衡器](../13-load-balancer.md) · [水平扩展](../13-load-balancer.md#水平扩展)
- [Web 服务器与反向代理](../14-reverse-proxy.md) · [API 服务器与应用层](../15-application.md) · [缓存](../17-cache.md)
- [NoSQL](../16-database.md#nosql) · [一致性模式](../09-consistency.md) · [可用性模式](../10-availability.md)

有的搜索非常热门，有的只执行一次。热门查询可以直接从 Redis 或 Memcached 等**内存缓存**返回结果，缩短响应时间，防止倒排索引服务和文档服务过载。内存缓存也有助于应对分布不均的流量和突发高峰。按案例采用的[延迟数据](../21-appendix/02-latency.md)，从内存顺序读取 1 MB 约需 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

爬虫服务还有几处可以优化。

- 考虑到数据量和请求量，倒排索引服务和文档服务可能需要大量使用[分片](../16-database.md#分片)和[按功能分库](../16-database.md#按功能分库)。
- DNS 查询可能成为瓶颈。爬虫服务可以自行维护 DNS 查询结果，定期刷新。
- 爬虫服务可以同时保持多个连接，借助[连接池](https://en.wikipedia.org/wiki/Connection_pool)改善性能、减少内存用量。改用 [UDP](../19-communication.md#udp) 也可能提高性能。
- 抓取网页会消耗大量带宽。要保持高吞吐量，就得留出足够的带宽。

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

译自 Donne Martin 的 [Design a web crawler](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/web_crawler/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/web_crawler/README-zh-Hans.md)。原仓库附有[爬虫代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/web_crawler/web_crawler_snippets.py)和 [MapReduce 代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/web_crawler/web_crawler_mapreduce.py)。参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原始文件以官方页面为准。
