---
description: 跟随 Donne Martin 的《系统设计入门》学习怎样构建可扩展的大型系统，从性能、一致性与可用性的取舍，读到数据库、缓存、通信协议，再用系统设计和面向对象设计面试题练习。
---

学习如何设计大型系统，为系统设计面试做准备。

!!! note "内容来源"
    本教程译自 Donne Martin 的 [The System Design Primer](https://github.com/donnemartin/system-design-primer)，参考[掘金翻译计划的简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/README-zh-Hans.md)。本站对照英文原文补译、校订并按章节编排。原作采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可，详见[译者与来源说明](22-credits.md#来源说明)。

## 学习与练习

- [内容简介与学习指引](01-guide.md) · [Anki 抽认卡](01-guide.md#anki-抽认卡) · [参与贡献](01-guide.md#参与贡献)
- [如何应对系统设计面试](02-interview.md) · [用纸笔估算](02-interview.md#用纸笔估算)
- [系统设计面试题与解答](03-cases/index.md) · [面向对象设计面试题与解答](04-objects/index.md)
- [其他系统设计面试题](21-appendix/03-questions.md)

![在 AWS 上服务千万用户的系统架构，流量经过负载均衡器分发到多个可用区](03-cases/images/scaling_aws_7.png){ width="1234" height="1666" }

## 系统设计主题索引

每个主题都会介绍相应的技术以及它的优缺点。**任何设计都需要权衡。** 各节还提供了进一步阅读的资料。

### 基本原理

- [系统设计基础](05-basics.md) · [可扩展性讲座](05-basics.md#第一步观看可扩展性讲座) · [可扩展性系列文章](05-basics.md#第二步阅读可扩展性系列文章) · [接下来的学习内容](05-basics.md#接下来的学习内容)
- [性能与可扩展性](06-scalability.md)
- [延迟与吞吐量](07-latency.md)
- [可用性与一致性](08-cap.md) · [CAP 理论](08-cap.md#cap-理论) · [CP](08-cap.md#cp一致性与分区容错性) · [AP](08-cap.md#ap可用性与分区容错性)
- [一致性模式](09-consistency.md) · [弱一致性](09-consistency.md#弱一致性) · [最终一致性](09-consistency.md#最终一致性) · [强一致性](09-consistency.md#强一致性)
- [可用性模式](10-availability.md) · [故障切换](10-availability.md#故障切换) · [复制](10-availability.md#复制) · [量化可用性](10-availability.md#量化可用性)

### 从客户端到应用层

- [域名系统（DNS）](11-dns.md)
- [内容分发网络（CDN）](12-cdn.md) · [推送式 CDN](12-cdn.md#推送式-cdn) · [拉取式 CDN](12-cdn.md#拉取式-cdn)
- [负载均衡器](13-load-balancer.md)
    - [主备模式](10-availability.md#主备模式) · [双活模式](10-availability.md#双活模式)
    - [四层负载均衡](13-load-balancer.md#四层负载均衡) · [七层负载均衡](13-load-balancer.md#七层负载均衡) · [水平扩展](13-load-balancer.md#水平扩展)
- [反向代理（Web 服务器）](14-reverse-proxy.md) · [负载均衡器与反向代理](14-reverse-proxy.md#负载均衡器与反向代理)
- [应用层](15-application.md) · [微服务](15-application.md#微服务) · [服务发现](15-application.md#服务发现)

![Twitter 时间线与搜索架构，写入服务向关注者分发推文，读取服务从缓存中获取时间线](03-cases/images/twitter.png){ width="1348" height="1390" }

### 数据库与缓存

- [数据库](16-database.md)
    - [关系型数据库管理系统](16-database.md#关系型数据库管理系统)
        - [主从复制](16-database.md#主从复制) · [主主复制](16-database.md#主主复制) · [按功能分库](16-database.md#按功能分库)
        - [分片](16-database.md#分片) · [反规范化](16-database.md#反规范化) · [SQL 调优](16-database.md#sql-调优)
    - [NoSQL](16-database.md#nosql)
        - [键值存储](16-database.md#键值存储) · [文档存储](16-database.md#文档存储) · [宽列存储](16-database.md#宽列存储) · [图数据库](16-database.md#图数据库)
    - [SQL 还是 NoSQL](16-database.md#sql-还是-nosql)
- [缓存](17-cache.md)
    - [客户端缓存](17-cache.md#客户端缓存) · [CDN 缓存](17-cache.md#cdn-缓存) · [Web 服务器缓存](17-cache.md#web-服务器缓存) · [数据库缓存](17-cache.md#数据库缓存) · [应用缓存](17-cache.md#应用缓存)
    - [缓存查询结果](17-cache.md#缓存查询结果) · [缓存对象](17-cache.md#缓存对象)
    - [何时更新缓存](17-cache.md#何时更新缓存) · [旁路缓存](17-cache.md#旁路缓存) · [直写](17-cache.md#直写) · [回写](17-cache.md#回写) · [提前刷新](17-cache.md#提前刷新)

### 异步处理、通信与安全

- [异步处理](18-async.md) · [消息队列](18-async.md#消息队列) · [任务队列](18-async.md#任务队列) · [背压](18-async.md#背压)
- [通信协议](19-communication.md) · [HTTP](19-communication.md#http) · [TCP](19-communication.md#tcp) · [UDP](19-communication.md#udp) · [RPC](19-communication.md#rpc) · [REST](19-communication.md#rest) · [RPC 与 REST 调用对照](19-communication.md#rpc-与-rest-调用对照)
- [安全](20-security.md)

### 附录与参考资料

- [附录](21-appendix/index.md) · [2 的次方表](21-appendix/01-powers.md) · [每个程序员都应该知道的延迟数据](21-appendix/02-latency.md)
- [其他系统设计面试题](21-appendix/03-questions.md) · [真实系统架构](21-appendix/04-architectures.md) · [各公司的系统架构](21-appendix/05-companies.md) · [公司工程博客](21-appendix/06-blogs.md)
- [正在完善的内容](22-credits.md#正在完善的内容) · [致谢](22-credits.md#致谢) · [联系方式](22-credits.md#联系方式) · [许可](22-credits.md#许可)

## 来源说明

原文见 [The System Design Primer 的主题索引](https://github.com/donnemartin/system-design-primer/blob/ae9bbd7b02d90b9866215de185217d33f39ab733/README.md#index-of-system-design-topics)。查阅于 2027 年 1 月 2 日，项目更新以官方页面为准。
