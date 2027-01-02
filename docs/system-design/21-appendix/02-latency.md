---
tags: [延迟数据, 延迟时间, 网络往返时间]
description: 查阅 CPU 缓存、主存、SSD、机械磁盘与网络往返等十五种操作的典型延迟，换算纳秒、微秒和毫秒，并根据原文的历史测量数据估算顺序读取吞吐量与每秒网络往返次数。
---

| 操作 | 延迟 | 原表换算与对照 |
| --- | ---: | --- |
| 访问 L1 缓存 | 0.5 ns | |
| 分支预测失败 | 5 ns | |
| 访问 L2 缓存 | 7 ns | L1 的 14 倍 |
| 获取或释放互斥锁 | 25 ns | |
| 访问主存 | 100 ns | 约为 L2 的 20 倍、L1 的 200 倍 |
| 用 Zippy 压缩 1 KB | 10 μs | 10,000 ns |
| 通过 1 Gbps 网络发送 1 KB | 10 μs | 10,000 ns |
| 从 SSD 随机读取 4 KB | 150 μs | 150,000 ns |
| 从主存顺序读取 1 MB | 250 μs | 250,000 ns |
| 在同一数据中心内往返一次 | 500 μs | 500,000 ns |
| 从 SSD 顺序读取 1 MB | 1 ms | 1,000 μs，主存的 4 倍 |
| 机械磁盘寻道 | 10 ms | 10,000 μs，数据中心内往返的 20 倍 |
| 通过 1 Gbps 网络顺序读取 1 MB | 10 ms | 主存的 40 倍、SSD 的 10 倍 |
| 从机械磁盘顺序读取 1 MB | 30 ms | 主存的 120 倍、SSD 的 30 倍 |
| 数据包从加利福尼亚到荷兰再返回 | 150 ms | 150,000 μs |

这些数字取自原文的历史估算。机械磁盘顺序读取 1 MB，表中按 30 ms 计算，约为主存的 120 倍。[案例](../03-cases/01-pastebin.md)和[配图](#延迟可视化)按 20 ms 计算，约为主存的 80 倍。表中 SSD 的顺序读取速度约为 1 GB/s。实际延迟随硬件、网络与工作负载而变化。

## 时间单位

- 1 纳秒（ns）＝ 10⁻⁹ 秒。
- 1 微秒（μs）＝ 10⁻⁶ 秒 ＝ 1,000 ns。
- 1 毫秒（ms）＝ 10⁻³ 秒 ＝ 1,000 μs ＝ 1,000,000 ns。

## 根据延迟估算吞吐量

- 从机械磁盘顺序读取，约 30 MB/s。
- 通过 1 Gbps 以太网顺序读取，约 100 MB/s。
- 从 SSD 顺序读取，约 1 GB/s。
- 从主存顺序读取，约 4 GB/s。
- 跨洲往返，每秒约 6 到 7 次。
- 在同一数据中心内往返，每秒约 2,000 次。

## 延迟可视化

![从左到右，黑色、蓝色、绿色和红色方块分别表示从纳秒到毫秒的不同时间尺度](images/latency.png){ width="1024" height="512" }

[原图](https://i.imgur.com/k0t1e.png)中每向右移动一栏，一个方块代表的时间就增加到前一栏的 100 倍。图中用 Zippy 压缩 1 KB 耗时 3 μs，从磁盘顺序读取 1 MB 耗时 20 ms。图和表分别保留了各自的测量值。

## 延伸阅读

- [每个程序员都应该知道的延迟数据，第一份整理](https://gist.github.com/jboner/2841832)
- [每个程序员都应该知道的延迟数据，第二份整理](https://gist.github.com/hellerbarde/2843375)
- [构建大型分布式系统的设计、经验与建议](http://www.cs.cornell.edu/projects/ladis2009/talks/dean-keynote-ladis2009.pdf)
- [构建大规模分布式系统的软件工程建议](https://static.googleusercontent.com/media/research.google.com/en//people/jeff/stanford-295-talk.pdf)
- [OSCHINA 中文译文](https://www.oschina.net/news/30009/every-programmer-should-know)

## 来源说明

译自 Donne Martin 的 [Latency numbers every programmer should know](https://github.com/donnemartin/system-design-primer/blob/master/README.md#latency-numbers-every-programmer-should-know)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，数据以原作者的官方页面为准。
