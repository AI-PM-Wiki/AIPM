---
description: 网络故障使分布式系统中的节点无法相互通信时，读取最新数据与持续响应请求之间会出现冲突。通过 CAP 理论理解一致性、可用性和分区容错性，以及 CP 和 AP 各适合什么场景。
---

## CAP 理论

![CAP 理论中的一致性、可用性和分区容错性，以及两两组合对应的区域](images/cap.png){ width="500" height="303" }

图源为 [Robert Greiner 对 CAP 理论的再讨论](https://robertgreiner.com/cap-theorem-revisited/)。

分布式系统无法同时给出以下三项保证。

- **一致性（Consistency）**。每次读取要么得到最近一次写入的结果，要么收到错误。
- **可用性（Availability）**。每个请求都能得到正常响应，但返回的数据未必是最新版本。
- **分区容错性（Partition tolerance）**。即使网络故障造成任意形式的分区，系统仍能继续运行。

网络并不可靠，系统需要能容忍网络分区。**发生分区时，就要在一致性与可用性之间做出取舍。**

### CP，一致性与分区容错性

等待网络分区另一端的节点响应，可能导致请求超时。如果业务要求读写具有原子性，CP 是合适的选择。

### AP，可用性与分区容错性

节点用手头能取到的数据响应请求，这份数据可能还没有包含最新写入。即使网络分区已经消除，写入操作传播到各节点也需要一些时间。

如果业务允许[最终一致性](09-consistency.md#最终一致性)，或者外部发生故障时系统仍须继续服务，可以选择 AP。

## 延伸阅读

- [再看 CAP 理论](https://robertgreiner.com/cap-theorem-revisited/)
- [用通俗的语言介绍 CAP 理论](http://ksat.me/a-plain-english-introduction-to-cap-theorem)
- [CAP 常见问题](https://github.com/henryr/cap-faq)
- [CAP 理论视频](https://www.youtube.com/watch?v=k-Yaq8AHlFA)

## 来源说明

译自 Donne Martin 的 [Availability vs consistency](https://github.com/donnemartin/system-design-primer/blob/master/README.md#availability-vs-consistency)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，图文以官方页面为准。
