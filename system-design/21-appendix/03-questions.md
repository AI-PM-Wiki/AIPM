---
description: 继续练习文件同步、搜索、在线文档、推荐、聊天、动态消息、图谱搜索、热门话题、分布式存储和 API 限流等系统设计面试题。每道题都保留原作者列出的论文、讲座、文章或讨论入口。
---

这些常见面试题各自附有讨论解法的资料。涉及同一问题的站内练习也列在题目旁边。

| 面试题 | 参考资料 |
| --- | --- |
| 设计类似 Dropbox 的文件同步服务 | [Dropbox 如何扩展](https://www.youtube.com/watch?v=PE4gwstWhmc) |
| 设计类似 Google 的搜索引擎 | [ACM Queue](http://queue.acm.org/detail.cfm?id=988407) · [面试题讨论](http://programmers.stackexchange.com/questions/38324/interview-question-how-would-you-implement-google-search) · [实现搜索引擎](http://www.ardendertat.com/2012/01/11/implementing-search-engines/) · [斯坦福大学的 Google 论文](http://infolab.stanford.edu/~backrub/google.html) |
| 设计类似 Google 的[可扩展网络爬虫](../03-cases/03-web-crawler.md) | [如何从头构建爬虫](https://www.quora.com/How-can-I-build-a-web-crawler-from-scratch) |
| 设计 Google 文档 | [Google MobWrite](https://code.google.com/p/google-mobwrite/) · [差异同步](https://neil.fraser.name/writing/sync/) |
| 设计类似 Redis 的[键值存储](../03-cases/06-query-cache.md) | [实现键值存储系列文章](http://codecapsule.com/2012/11/07/ikvs-implementing-a-key-value-store-table-of-contents/) · [Amazon Dynamo 论文](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf) · [Redis 入门](http://www.slideshare.net/dvirsky/introduction-to-redis) |
| 设计类似 Memcached 的缓存系统 | [Memcached 入门](http://www.slideshare.net/oemebamo/introduction-to-memcached) |
| 设计类似 Amazon 的推荐系统 | [Hulu 推荐系统](https://web.archive.org/web/20170406065247/http://tech.hulu.com/blog/2011/09/19/recommendation-system.html) · [IJCAI 教程](http://ijcai13.org/files/tutorial_slides/td3.pdf) |
| 设计类似 Bitly 的[短链接系统](../03-cases/01-pastebin.md) | [系统设计笔记](http://n00tc0d3r.blogspot.com/) |
| 设计类似 WhatsApp 的聊天应用 | [WhatsApp 架构](http://highscalability.com/blog/2014/2/26/the-whatsapp-architecture-facebook-bought-for-19-billion.html) |
| 设计类似 Instagram 的照片分享系统 | [Flickr 架构](http://highscalability.com/flickr-architecture) · [Instagram 架构](http://highscalability.com/blog/2011/12/6/instagram-architecture-14-million-users-terabytes-of-photos.html) |
| 设计 Facebook 的[动态消息](../03-cases/02-twitter.md)功能 | [常用做法](http://www.quora.com/What-are-best-practices-for-building-something-like-a-News-Feed) · [扩展时要考虑的问题](http://www.quora.com/Activity-Streams/What-are-the-scaling-issues-to-keep-in-mind-while-developing-a-social-network-feed) · [Etsy 动态流架构](http://www.slideshare.net/danmckinley/etsy-activity-feeds-architecture) |
| 设计 Facebook 时间线 | [Facebook 工程笔记](https://www.facebook.com/note.php?note_id=10150468255628920) · [反规范化怎样支持时间线](http://highscalability.com/blog/2012/1/23/facebook-timeline-brought-to-you-by-the-power-of-denormaliza.html) |
| 设计 Facebook 的聊天功能 | [Erlang 在 Facebook 的应用](http://www.erlang-factory.com/upload/presentations/31/EugeneLetuchy-ErlangatFacebook.pdf) · [Facebook 工程笔记](https://www.facebook.com/note.php?note_id=14218138919&id=9445547199&index=0) |
| 设计类似 Facebook 的图谱搜索 | [基础设施](https://www.facebook.com/notes/facebook-engineering/under-the-hood-building-out-the-infrastructure-for-graph-search/10151347573598920) · [索引与排名](https://www.facebook.com/notes/facebook-engineering/under-the-hood-indexing-and-ranking-in-graph-search/10151361720763920) · [自然语言接口](https://www.facebook.com/notes/facebook-engineering/under-the-hood-the-natural-language-interface-of-graph-search/10151432733048920) |
| 设计类似 Cloudflare 的内容分发网络 | [全球分布式内容分发](https://figshare.com/articles/Globally_distributed_content_delivery/6605972) |
| 设计类似 Twitter 的热门话题系统 | [用 Storm 实现实时热门话题](http://www.michael-noll.com/blog/2013/01/18/implementing-real-time-trending-topics-in-storm/) · [尽早发现 Twitter 热点](http://snikolov.wordpress.com/2012/11/14/early-detection-of-twitter-trends/) |
| 设计随机 ID 生成系统 | [Twitter 对 Snowflake 的介绍](https://blog.twitter.com/2010/announcing-snowflake) · [Snowflake 源码](https://github.com/twitter/snowflake/) |
| 返回一段时间内出现次数最多的 k 种请求 | [加州大学圣塔芭芭拉分校的研究报告](https://www.cs.ucsb.edu/sites/default/files/documents/2005-23.pdf) · [伍斯特理工学院的论文](http://davis.wpi.edu/xmdv/docs/EDBT11-diyang.pdf) |
| 设计一个由多个数据中心提供数据的系统 | [Google 怎样从多个数据中心提供数据](http://highscalability.com/blog/2009/8/24/how-google-serves-data-from-multiple-datacenters.html) |
| 设计一款多人在线纸牌游戏 | [异步多人游戏](https://web.archive.org/web/20180929181117/http://www.indieflashblog.com/how-to-create-an-asynchronous-multiplayer-game.html) · [实时多人游戏](http://buildnewgames.com/real-time-multiplayer/) |
| 设计垃圾回收系统 | [编写第一个垃圾回收器](http://journal.stuffwithstuff.com/2013/12/08/babys-first-garbage-collector/) · [华盛顿大学的课程资料](http://courses.cs.washington.edu/courses/csep521/07wi/prj/rick.pdf) |
| 设计 API 限流器 | [Stripe 的限流设计](https://stripe.com/blog/rate-limiters) |
| 设计类似纳斯达克或 Binance 的交易所 | [Jane Street 讲座](https://youtu.be/b1e4t2k2KJY) · [用 Go 构建交易引擎](https://around25.com/blog/building-a-trading-engine-for-a-crypto-exchange/) · [用 Go 实现限价订单簿](http://bhomnick.net/building-a-simple-limit-order-in-go/) |
| 增加一道系统设计题 | [参与贡献](../01-guide.md#参与贡献) |

## 来源说明

译自 Donne Martin 的 [Additional system design interview questions](https://github.com/donnemartin/system-design-primer/blob/master/README.md#additional-system-design-interview-questions)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日。原文列出的部分历史文章需要通过存档或登录后阅读，访问条件以官方页面为准。
