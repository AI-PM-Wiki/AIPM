---
description: 八道常见系统设计面试题，涵盖短链接、时间线、网络爬虫、个人财务、社交图、搜索缓存、分类销售排行和 AWS 扩展。每道题都附有设计过程、架构图和可继续讨论的问题。
---

下面是常见的系统设计面试题。每道题都附有讨论示例和架构图，部分解答还配有代码。练习时可以按照[面试的四个步骤](../02-interview.md)提出自己的方案，再与参考解答对照。

| 面试题 | 参考解答 |
| --- | --- |
| 设计 Pastebin.com 或 Bitly | [文本分享与短链接](01-pastebin.md) |
| 设计 Twitter 时间线与搜索，或 Facebook 动态消息与搜索 | [发布、分发、读取与检索](02-twitter.md) |
| 设计网络爬虫 | [抓取网页并建立索引](03-web-crawler.md) |
| 设计 Mint.com | [汇总交易并推荐预算](04-mint.md) |
| 为社交网络设计数据结构 | [查找两人之间的最短路径](05-social-graph.md) |
| 为搜索引擎设计键值存储 | [缓存最近的查询结果](06-query-cache.md) |
| 设计 Amazon 商品分类销售排行榜 | [计算各品类一周内的畅销商品](07-sales-rank.md) |
| 在 AWS 上设计支持百万用户的系统 | [从单机扩展到千万用户](08-scaling-aws.md) |
| 增加一道系统设计题 | [参与贡献](../01-guide.md#参与贡献) |

## 设计 Pastebin 或 Bitly

[查看题目与解答](01-pastebin.md)

![Pastebin 将短链接元数据与文本分开存储，用日志统计访问量](images/pastebin.png){ width="936" height="1360" }

## 设计 Twitter 时间线与搜索

[查看题目与解答](02-twitter.md)。Facebook 动态消息与搜索也属于同类问题。

![Twitter 写入、分发、时间线缓存与搜索索引](images/twitter.png){ width="1348" height="1390" }

## 设计网络爬虫

[查看题目与解答](03-web-crawler.md)

![爬虫从队列读取网址，处理网页并构建搜索索引](images/web_crawler.png){ width="1078" height="1304" }

## 设计 Mint.com

[查看题目与解答](04-mint.md)

![Mint.com 连接金融机构、提取交易并按类别汇总支出](images/mint.png){ width="1308" height="1332" }

## 为社交网络设计数据结构

[查看题目与解答](05-social-graph.md)

![社交图服务从多台服务器读取用户及好友关系](images/social_graph.png){ width="774" height="1042" }

## 为搜索引擎设计键值存储

[查看题目与解答](06-query-cache.md)

![搜索服务通过分布式内存缓存复用查询结果](images/query_cache.png){ width="542" height="1096" }

## 设计 Amazon 商品分类销售排行榜

[查看题目与解答](07-sales-rank.md)

![从销售日志计算各品类的商品排名，供用户查询](images/sales_rank.png){ width="924" height="1376" }

## 在 AWS 上设计支持百万用户的系统

[查看题目与解答](08-scaling-aws.md)

![AWS 上跨可用区的 Web 服务、应用服务、缓存和数据库](images/scaling_aws_7.png){ width="1234" height="1666" }

## 来源说明

题目与图示来自 Donne Martin 的 [System design interview questions with solutions](https://github.com/donnemartin/system-design-primer/blob/master/README.md#system-design-interview-questions-with-solutions) 和[配套解答](https://github.com/donnemartin/system-design-primer/tree/master/solutions/system_design)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原始文件以官方页面为准。
