---
description: 从 MapReduce、Bigtable、Spanner、GFS、Kafka 等真实系统的论文和工程分享中，找出共同的设计原则、技术与模式，理解每个组件解决的问题、适用条件和局限。
---

![Twitter 大规模时间线系统的组件和数据流](images/timeline.png){ width="1475" height="1101" }

图源为 [Twitter 如何扩展时间线](https://www.infoq.com/presentations/Twitter-Timeline-Scalability)。

阅读这些文章时，不必穷究每一处实现细节。找出不同系统共用的原则、技术和模式，研究每个组件解决什么问题、在哪些情况下适用、在哪些情况下效果不佳，再回顾设计者从中学到了什么。

## 数据处理

| 系统 | 用途 | 参考资料 |
| --- | --- | --- |
| **MapReduce** | Google 的分布式数据处理模型 | [Google 论文](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/mapreduce-osdi04.pdf) |
| **Spark** | Databricks 的分布式数据处理系统 | [Spark 架构](http://www.slideshare.net/AGrishchenko/apache-spark-architecture) |
| **Storm** | Twitter 的分布式数据处理系统 | [Storm 介绍](http://www.slideshare.net/previa/storm-16094009) |

## 数据存储

| 系统 | 用途 | 参考资料 |
| --- | --- | --- |
| **Bigtable** | Google 的分布式宽列数据库 | [Bigtable 论文](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) |
| **HBase** | Bigtable 的开源实现 | [HBase 入门](http://www.slideshare.net/alexbaranau/intro-to-hbase) |
| **Cassandra** | Facebook 的分布式宽列数据库 | [特性介绍](http://www.slideshare.net/planetcassandra/cassandra-introduction-features-30103666) |
| **DynamoDB** | Amazon 支持文档模型的数据库 | [相关背景，Dynamo 论文](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf) |
| **MongoDB** | 面向文档的数据库 | [MongoDB 入门](http://www.slideshare.net/mdirolf/introduction-to-mongodb) |
| **Spanner** | Google 的全球分布式数据库 | [Spanner 论文](http://research.google.com/archive/spanner-osdi2012.pdf) |
| **Memcached** | 分布式内存缓存系统 | [Memcached 入门](http://www.slideshare.net/oemebamo/introduction-to-memcached) |
| **Redis** | 支持持久化和多种值类型的分布式内存缓存系统 | [Redis 入门](http://www.slideshare.net/dvirsky/introduction-to-redis) |

## 文件系统

| 系统 | 用途 | 参考资料 |
| --- | --- | --- |
| **Google File System（GFS）** | Google 的分布式文件系统 | [GFS 论文](http://static.googleusercontent.com/media/research.google.com/zh-CN/us/archive/gfs-sosp2003.pdf) |
| **Hadoop 分布式文件系统（HDFS）** | 借鉴 GFS 设计的开源实现 | [HDFS 设计](https://hadoop.apache.org/docs/stable/hadoop-project-dist/hadoop-hdfs/HdfsDesign.html) |

## 其他系统

| 系统 | 用途 | 参考资料 |
| --- | --- | --- |
| **Chubby** | Google 为松耦合分布式系统提供的锁服务 | [Chubby 论文](http://static.googleusercontent.com/external_content/untrusted_dlcp/research.google.com/en/us/archive/chubby-osdi06.pdf) |
| **Dapper** | 分布式系统的追踪基础设施 | [Dapper 论文](http://static.googleusercontent.com/media/research.google.com/en//pubs/archive/36356.pdf) |
| **Kafka** | LinkedIn 的发布订阅消息队列 | [Kafka 介绍](http://www.slideshare.net/mumrah/kafka-talk-tri-hug) |
| **ZooKeeper** | 提供同步和协调能力的集中式基础设施与服务 | [ZooKeeper 入门](http://www.slideshare.net/sauravhaloi/introduction-to-apache-zookeeper) |

想增加一个架构案例？欢迎[参与贡献](../01-guide.md#参与贡献)。

## 来源说明

译自 Donne Martin 的 [Real world architectures](https://github.com/donnemartin/system-design-primer/blob/master/README.md#real-world-architectures)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，系统介绍沿用各篇文章发表时的背景，具体信息以官方页面为准。
