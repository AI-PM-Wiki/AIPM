---
description: 初学系统设计时，可以借助哈佛大学的可扩展性讲座和四篇配套文章，了解垂直扩展、水平扩展、缓存、负载均衡、数据库复制与分区的用途和代价，再学习设计大型系统时常见的三组取舍。
---

刚接触系统设计？可以从常用的设计原则入手，弄清楚它们各自的含义、用法和优缺点。

## 第一步，观看可扩展性讲座

[哈佛大学的可扩展性讲座](https://www.youtube.com/watch?v=-W9F__D3oY4)讨论了六个主题。

- 垂直扩展
- [水平扩展](13-load-balancer.md#水平扩展)
- [缓存](17-cache.md)
- [负载均衡](13-load-balancer.md)
- [数据库复制](16-database.md#主从复制)
- [数据库分区](16-database.md#分片)

## 第二步，阅读可扩展性系列文章

[可扩展性系列文章](https://web.archive.org/web/20221030091841/http://www.lecloud.net/tagged/scalability/chrono)分为四篇。

1. [复制服务实例](https://web.archive.org/web/20220530193911/https://www.lecloud.net/post/7295452622/scalability-for-dummies-part-1-clones)
2. [数据库](https://web.archive.org/web/20220602114024/https://www.lecloud.net/post/7994751381/scalability-for-dummies-part-2-database)
3. [缓存](https://web.archive.org/web/20230126233752/https://www.lecloud.net/post/9246290032/scalability-for-dummies-part-3-cache)
4. [异步处理](https://web.archive.org/web/20220926171507/https://www.lecloud.net/post/9699762917/scalability-for-dummies-part-4-asynchronism)

## 接下来的学习内容

接下来会遇到三组设计上的取舍。

- [性能与可扩展性](06-scalability.md)
- [延迟与吞吐量](07-latency.md)
- [可用性与一致性](08-cap.md)

记住，**任何设计都需要权衡**。带着这一点继续学习 [DNS](11-dns.md)、[CDN](12-cdn.md) 和[负载均衡器](13-load-balancer.md)等具体技术。

## 来源说明

译自 Donne Martin 的 [System design topics: start here](https://github.com/donnemartin/system-design-primer/blob/master/README.md#system-design-topics-start-here)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，讲座和文章以官方页面为准。
