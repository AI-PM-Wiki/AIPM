---
description: 系统设计面试是一场由候选人主导的开放式讨论。以短链接服务为例，学习怎样确认需求与约束，画出总体架构，设计核心组件，估算数据量和请求量，并根据瓶颈选择扩展方案。
---

系统设计面试是一场**开放式的讨论**，面试官希望你来主导。你可以按以下四个步骤展开讨论，再用同样的方法练习[系统设计面试题](03-cases/index.md)，熟悉整个过程。

## 第一步，明确用例、约束和假设

收集需求，界定问题范围。主动提问，弄清楚使用场景和限制条件，再和面试官讨论你的假设。

- 谁会使用这个系统？他们会怎样使用？
- 有多少用户？
- 系统需要完成哪些工作？
- 输入和输出分别是什么？
- 预计需要处理多少数据？
- 每秒会收到多少请求？
- 预计读写比例是多少？

## 第二步，提出总体设计

画出主要组件以及组件之间的连接，说明为什么这样设计。总体设计需要涵盖所有重要组件。

## 第三步，设计核心组件

逐一讨论核心组件的设计。假如面试官请你[设计一个短链接服务](03-cases/01-pastebin.md)，可以从这几个方面入手。

- 如何为完整 URL 生成并保存哈希值？
    - 怎样使用 [MD5 和 Base62](03-cases/01-pastebin.md#生成短链接)？
    - 发生哈希冲突时怎么办？
    - 选择 [SQL 还是 NoSQL](16-database.md#sql-还是-nosql)？
    - 如何设计数据库表结构？
- 如何根据短链接找到完整 URL？要怎样查询数据库？
- 如何设计 API？怎样进行面向对象设计？

## 第四步，扩展系统

在给定的约束下找出瓶颈，讨论可行的解决方案和各自的代价。为了让系统承受更高的负载，你需要引入[负载均衡](13-load-balancer.md)、[水平扩展](13-load-balancer.md#水平扩展)、[缓存](17-cache.md)或[数据库分片](16-database.md#分片)吗？

每种方案都有取舍。可以参照[可扩展系统的设计原则](index.md#系统设计主题索引)逐个解决瓶颈。

## 用纸笔估算

面试官可能会让你当场做一些估算。[附录](21-appendix/index.md)中的数据可以随时查阅。

- [如何用纸笔估算，帮助选择设计方案](http://highscalability.com/blog/2011/1/26/google-pro-tip-use-back-of-the-envelope-calculations-to-choo.html)
- [2 的次方表](21-appendix/01-powers.md)
- [每个程序员都应该知道的延迟数据](21-appendix/02-latency.md)

## 延伸阅读

想知道面试中可能遇到什么，可以参考以下资料。

- [怎样在系统设计面试中发挥出色](https://web.archive.org/web/20210505130322/https://www.palantir.com/2011/10/how-to-rock-a-systems-design-interview/)
- [系统设计面试](http://www.hiredintech.com/system-design)
- [架构与系统设计面试简介](https://www.youtube.com/watch?v=ZgdS0EUmn70)
- [系统设计面试模板](https://leetcode.com/discuss/career/229177/My-System-Design-Template)

## 来源说明

译自 Donne Martin 的 [How to approach a system design interview question](https://github.com/donnemartin/system-design-primer/blob/master/README.md#how-to-approach-a-system-design-interview-question)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，外部资料以官方页面为准。
