---
description: 从关系型数据库的事务特性出发，理解复制、按功能分库、分片、反规范化和 SQL 调优各自解决的问题，再比较键值、文档、宽列和图数据库的模型与用途，判断怎样选择 SQL 或 NoSQL。
---

![从单一数据库发展到读副本、按功能划分的数据库以及分片存储](images/database.png){ width="2184" height="1276" }

图源为[如何支持最初的一千万用户](https://www.youtube.com/watch?v=kKjm4ehYiMs)。

## 关系型数据库管理系统

关系型数据库管理系统（RDBMS）用表来组织数据。通常用 **ACID** 描述关系型数据库[事务](https://en.wikipedia.org/wiki/Database_transaction)的四项特性。

- **原子性（Atomicity）**。一个事务中的操作要么全部完成，要么全部不执行。
- **一致性（Consistency）**。每个事务都让数据库从一个有效状态转到另一个有效状态。
- **隔离性（Isolation）**。在可串行化的隔离级别下，并发执行多个事务，结果与按某种顺序逐个执行相同。
- **持久性（Durability）**。事务一旦提交，产生的更改就会保留下来。

扩展关系型数据库的常用技术包括[主从复制](#主从复制)、[主主复制](#主主复制)、[按功能分库](#按功能分库)、[分片](#分片)、[反规范化](#反规范化)和 [SQL 调优](#sql-调优)。

### 主从复制

主库处理读写请求，把写入操作复制到一个或多个只提供读取服务的从库。从库还可以把写入继续复制给其他从库，形成树状结构。主库离线后，系统可以按只读模式继续运行，直到某个从库被提升为主库，或新的主库准备就绪。

![主库处理读写请求，再把写入复制到多个只读副本](images/primary_replica.png){ width="1246" height="839" }

图源为[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)。

#### 主从复制的局限

把从库提升为主库需要额外的逻辑。此外，两种复制方式都会遇到[复制的共同问题](#复制的共同问题)。

### 主主复制

两个主库都能读写，写入时需要彼此协调。如果其中一台出现故障，系统仍然能够继续处理读写请求。

![两台主库都接受写入，并将更改复制给对方](images/dual_primary.png){ width="1028" height="610" }

图源为[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)。

#### 主主复制的局限

- 需要引入[负载均衡器](13-load-balancer.md)或调整应用逻辑，决定向哪个主库写入。
- 许多主主复制系统只能提供较宽松的一致性，难以完全满足 ACID。要同步写入，又会增加写入延迟。
- 写入节点越多，延迟越高，解决冲突就越重要。
- 还要考虑[复制的共同问题](#复制的共同问题)。

### 复制的共同问题

- 主库可能在新数据复制到其他节点之前发生故障，造成数据丢失。
- 只读副本需要重放写入操作。写入量很大时，副本忙于重放，能处理的读取请求就会减少。
- 只读副本越多，需要复制的数据越多，复制延迟也可能越大。
- 在一些系统中，主库能通过多个线程并行写入，只读副本却只能使用单个线程顺序重放。
- 复制需要更多硬件，也会增加系统复杂度。

延伸阅读包括[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)和[多主复制](https://en.wikipedia.org/wiki/Multi-master_replication)。

### 按功能分库

![论坛、用户和产品数据分别由独立数据库负责](images/federation.png){ width="594" height="768" }

图源与延伸阅读见[如何支持最初的一千万用户](https://www.youtube.com/watch?v=kKjm4ehYiMs)。

按功能分库（Federation，也叫功能分区）是按业务功能划分数据库。例如，可以为**论坛**、**用户**和**产品**各建一个数据库。每个库承担的读写流量减少了，复制延迟也随之降低。

单个库变小后，内存能容纳其中更大比例的数据。缓存的局部性得到改善，命中率也会提高。写入无须全部经过同一个主库串行处理，可以并行写入多个库，提高吞吐量。

#### 按功能分库的局限

- 如果某一项功能本身就很庞大，或单张表就非常大，按功能分库的效果有限。
- 需要修改应用逻辑，决定每次读写访问哪个数据库。
- 通过[服务器链接](http://stackoverflow.com/questions/5145637/querying-data-by-joining-two-tables-in-two-database-on-different-servers)联结两个数据库的数据更复杂。
- 需要更多硬件，系统也会更复杂。

### 分片

![一张表中的数据按分片规则分布到不同数据库，每个库只保存其中一部分](images/sharding.png){ width="642" height="728" }

图源为[可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)。

分片（Sharding）把数据分布在不同的数据库里，每个数据库只管理其中一部分。以用户数据库为例，用户越多，集群里就可以加入更多分片。

和[按功能分库](#按功能分库)一样，分片减少了单个数据库的读写流量和复制量，提高了缓存命中率。索引也变小了，查询通常会更快。一个分片发生故障时，其他分片仍能工作，不过还需要某种形式的复制来防止数据丢失。多个分片可以并行写入，因而也能提高吞吐量。

给用户表分片时，常见做法是按用户姓氏的首字母或所在地区划分。

#### 分片的局限

- 应用逻辑需要适应分片，SQL 查询可能变得复杂。
- 数据和负载可能分布不均。如果许多活跃用户集中在同一个分片上，它的负载就会高于其他分片。
    - 重新平衡各分片会增加复杂度。采用[一致性哈希](http://www.paperplanes.de/2011/12/9/the-magic-of-consistent-hashing.html)的分片函数可以减少需要迁移的数据量。
- 跨分片联结数据更加复杂。
- 分片需要更多硬件，也会增加系统复杂度。

延伸阅读包括[分片时代的到来](http://highscalability.com/blog/2009/8/6/an-unorthodox-approach-to-database-design-the-coming-of-the.html)、[数据库分片架构](https://en.wikipedia.org/wiki/Shard_(database_architecture))和[一致性哈希](http://www.paperplanes.de/2011/12/9/the-magic-of-consistent-hashing.html)。

### 反规范化

反规范化（Denormalization）以一部分写入性能换取读取性能。把同一份数据写进多张表，就可以省去代价高昂的联结操作。[PostgreSQL](https://en.wikipedia.org/wiki/PostgreSQL)、Oracle 等关系型数据库支持[物化视图](https://en.wikipedia.org/wiki/Materialized_view)，可以借此保存冗余信息，并通过刷新维持副本一致。

采用[按功能分库](#按功能分库)、[分片](#分片)等技术分散存储数据后，跨数据中心的联结更加复杂。反规范化有时能省去这样的联结。

许多系统的读取次数远多于写入次数，读写比可以达到 100∶1，甚至 1000∶1。如果读取涉及复杂的数据库联结，光是磁盘操作就可能消耗大量时间。

#### 反规范化的代价

- 同一份数据要存储多次。
- 可以用约束帮助多个副本保持同步，数据库设计也因此更复杂。
- 写入负载很高时，反规范化数据库的性能可能低于规范化数据库。

延伸阅读见[反规范化](https://en.wikipedia.org/wiki/Denormalization)。

### SQL 调优

SQL 调优涉及很多方面，已有大量[相关著作](https://www.amazon.com/s/ref=nb_sb_noss_2?url=search-alias%3Daps&field-keywords=sql+tuning)。要重现并找出瓶颈，**基准测试**和**性能分析**都很重要。

- 用 [ab](http://httpd.apache.org/docs/2.2/programs/ab.html) 等工具模拟高负载，进行基准测试。
- 启用[慢查询日志](http://dev.mysql.com/doc/refman/5.7/en/slow-query-log.html)等工具，追踪性能问题。

测试和分析结果会告诉你，下面哪些优化值得尝试。这里沿用原文的 MySQL 示例，实际存储方式取决于版本、存储引擎和行格式。

#### 改进表结构

- MySQL 可以按连续的数据块写入磁盘，以便快速访问。
- 固定长度的字段可以使用 `CHAR`。`CHAR` 方便直接定位，使用 `VARCHAR` 时还需要确定当前字符串的边界，才能找到下一个字符串。
- 博客正文等大段文本适合使用 `TEXT`，配合全文索引还能进行布尔搜索。文本单独存放时，行内会保存指向文本块的指针。
- 较大的整数可以使用 `INT`。32 位无符号整数可表示 0 到 2³² − 1，最大值约为 43 亿。
- 金额使用 `DECIMAL`，避免浮点表示带来的误差。
- 对于大型二进制对象（BLOB），可以把对象保存在别处，数据库只保存获取对象的位置。
- 8 位无符号整数能表示的最大值是 255。在某些数据库与字符编码组合中，`VARCHAR(255)` 可以充分利用一个字节的长度信息。
- 适用时可以加上 `NOT NULL` 约束，以[改善查询性能](http://stackoverflow.com/questions/1017239/how-do-null-values-affect-performance-in-a-database-search)。

#### 选择合适的索引

- 为 `SELECT`、`GROUP BY`、`ORDER BY`、`JOIN` 经常涉及的列建立索引，可能加快查询。
- 常用索引结构是能自行保持平衡的 [B 树](https://en.wikipedia.org/wiki/B-tree)。它保持数据有序，便于顺序访问，查找、插入和删除的时间复杂度为对数级。
- 缓存在内存中的索引会占用额外空间。
- 写入时还要更新索引，因此写入可能变慢。
- 批量载入大量数据时，暂时禁用索引，等数据载入后再重建，有时会更快。

#### 避免开销过大的联结

如果联结影响了性能，可以考虑[反规范化](#反规范化)。

#### 对表进行分区

把频繁访问的数据放到单独的表里，更容易让这些数据常驻内存。

#### 调整查询缓存

在某些场景下，MySQL 5.7 的[查询缓存](https://dev.mysql.com/doc/refman/5.7/en/query-cache.html)可能引发[性能问题](https://www.percona.com/blog/2016/10/12/mysql-5-7-performance-tuning-immediately-after-installation/)。

#### SQL 调优延伸阅读

- [优化 MySQL 查询的技巧](http://aiddroid.com/10-tips-optimizing-mysql-queries-dont-suck/)
- [为什么经常看到 VARCHAR(255)？](http://stackoverflow.com/questions/1217466/is-there-a-good-reason-i-see-varchar255-used-so-often-as-opposed-to-another-l)
- [空值怎样影响查询性能？](http://stackoverflow.com/questions/1017239/how-do-null-values-affect-performance-in-a-database-search)
- [慢查询日志](http://dev.mysql.com/doc/refman/5.7/en/slow-query-log.html)

## NoSQL

NoSQL 涵盖**键值存储**、**文档存储**、**宽列存储**和**图数据库**等多种组织数据的方式。数据往往经过反规范化，联结通常交给应用程序处理。原文讨论的许多 NoSQL 存储采用[最终一致性](09-consistency.md#最终一致性)，对完整 ACID 事务的支持有限。

人们常用 **BASE** 描述这类数据库的特性。从 [CAP 理论](08-cap.md#cap-理论)的角度看，BASE 更重视可用性。

- **基本可用（Basically Available）**。系统保证基本的服务可用性。
- **软状态（Soft State）**。即使没有新的输入，系统状态也可能随时间变化。
- **最终一致性（Eventual Consistency）**。如果一段时间内没有新的输入，系统最终会达到一致状态。

除了决定使用 [SQL 还是 NoSQL](#sql-还是-nosql)，还需要了解哪一种 NoSQL 存储更适合自己的用例。

### 键值存储

> 可以把它看作一张[哈希表](04-objects/01-hash-map.md)。

键值存储通常使用内存或 SSD。按键读写的平均时间复杂度可以达到 O(1)。有些存储按[字典序](https://en.wikipedia.org/wiki/Lexicographical_order)维护键，便于高效地取出某个范围内的记录。值还可以带有元数据。

键值存储性能很高，适用于简单的数据模型或频繁变化的数据，例如[内存缓存](17-cache.md#应用缓存)。它提供的操作有限，需要其他操作时，相应的复杂性就转移到了应用层。

文档存储等更复杂的系统可以建立在键值存储之上，一些图数据库也采用这种做法。

#### 键值存储延伸阅读

- [键值数据库](https://en.wikipedia.org/wiki/Key-value_database)
- [键值存储的局限](http://stackoverflow.com/questions/4056093/what-are-the-disadvantages-of-using-a-key-value-table-over-nullable-columns-or)
- [Redis 架构](http://qnimate.com/overview-of-redis-architecture/) · [Memcached 内部结构](https://adayinthelifeof.nl/2011/02/06/memcache-internals/)

### 文档存储

> 可以把它看作以文档为值的键值存储。

文档存储以 XML、JSON 或二进制文档等为中心。一份文档保存某个对象的全部信息。数据库提供 API 或查询语言，允许根据文档的内部结构查询。许多键值存储也能处理值的元数据，两种存储的界限因而不总是那么分明。

不同系统可以通过集合、标签、元数据或目录组织文档。即使放在同一组里，两份文档的字段也可能完全不同。

[MongoDB](https://www.mongodb.com/mongodb-architecture) 和 [CouchDB](https://blog.couchdb.org/2016/08/01/couchdb-2-0-architecture/) 等文档数据库提供了类似 SQL 的复杂查询能力。DynamoDB 同时支持键值和文档两种模型，相关背景可参阅 [Dynamo 论文](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/decandia07dynamo.pdf)。

文档存储很灵活，常用于处理偶尔发生变化的数据。

#### 文档存储延伸阅读

- [面向文档的数据库](https://en.wikipedia.org/wiki/Document-oriented_database)
- [MongoDB 架构](https://www.mongodb.com/mongodb-architecture) · [CouchDB 架构](https://blog.couchdb.org/2016/08/01/couchdb-2-0-architecture/) · [Elasticsearch 架构](https://www.elastic.co/blog/found-elasticsearch-from-the-bottom-up)

### 宽列存储

![同一列族中的各行用行键标识，每行可以包含不同的列](images/wide_column.png){ width="581" height="231" }

图源为 [SQL 与 NoSQL 简史](http://blog.grio.com/2015/11/sql-nosql-a-brief-history.html)。

> 可以把它看作一组嵌套映射 `ColumnFamily<RowKey, Columns<ColKey, Value, Timestamp>>`。

宽列存储的基本数据单元是列，即一个名称和值组成的键值对。列可以归入列族，列族类似 SQL 中的表。多个列族还可以组成超级列族。用行键定位一行后，可以单独访问其中的列。行键相同的列构成一行，每个值都附带时间戳，用于管理版本、解决冲突。

Google 推出的 [Bigtable](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) 开创了宽列存储这一模式，影响了 Hadoop 生态中常用的开源数据库 [HBase](https://www.edureka.co/blog/hbase-architecture/) 和 Facebook 开发的 [Cassandra](http://docs.datastax.com/en/cassandra/3.0/cassandra/architecture/archIntro.html)。在这类系统里，按字典序维护的键可以支持高效的范围查询。

宽列存储具有很高的可用性和可扩展性，常用于处理规模很大的数据集。

#### 宽列存储延伸阅读

- [SQL 与 NoSQL 简史](http://blog.grio.com/2015/11/sql-nosql-a-brief-history.html)
- [Bigtable 架构](http://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf) · [HBase 架构](https://www.edureka.co/blog/hbase-architecture/) · [Cassandra 架构](http://docs.datastax.com/en/cassandra/3.0/cassandra/architecture/archIntro.html)

### 图数据库

![属性图用节点表示实体，用带有名称和方向的边表示实体之间的关系](images/graph.png){ width="616" height="436" }

图源为[维基百科的属性图示例](https://en.wikipedia.org/wiki/File:GraphDatabase_PropertyGraph.png)。

> 抽象模型是图。

每个节点代表一条记录，每条边代表两个节点之间的关系。图数据库针对复杂关系做了优化，尤其适合涉及大量外键或多对多关系的数据。

例如，[社交网络](03-cases/05-social-graph.md)中的关系很复杂，图数据库可以提供很好的性能。原文写作时，这类数据库还比较新，使用范围有限，开发工具和资料可能不容易找到，许多系统只能通过 [REST API](19-communication.md#rest) 访问。

#### 图数据库延伸阅读

- [图数据库](https://en.wikipedia.org/wiki/Graph_database)
- [Neo4j](https://neo4j.com/) · [FlockDB](https://blog.twitter.com/2010/introducing-flockdb)

### NoSQL 延伸阅读

- [BASE 术语解释](http://stackoverflow.com/questions/3342497/explanation-of-base-terminology)
- [NoSQL 数据库调查与选择指南](https://medium.com/baqend-blog/nosql-databases-a-survey-and-decision-guidance-ea7823a822d#.wskogqenq)
- [数据库的可扩展性](https://web.archive.org/web/20220602114024/https://www.lecloud.net/post/7994751381/scalability-for-dummies-part-2-database)
- [NoSQL 入门](https://www.youtube.com/watch?v=qI_g07C_Q5I) · [NoSQL 模式](http://horicky.blogspot.com/2009/11/nosql-patterns.html)

## SQL 还是 NoSQL

![关系型数据库与不同 NoSQL 存储模型的适用场景](images/sql_nosql.png){ width="553" height="316" }

图源为[从 RDBMS 迁移到 NoSQL](https://www.infoq.com/articles/Transition-RDBMS-NoSQL/)。

### 选择 SQL 的理由

- 数据结构明确，模式严格，数据之间存在关系。
- 需要复杂的联结或事务。
- 扩展数据库已有清晰的模式可循。
- 开发者、社区、代码和工具等资源更加成熟。
- 通过索引查找数据非常快。

### 选择 NoSQL 的理由

- 数据是半结构化或非关系型的，模式需要动态变化或具有较高的灵活性。
- 不需要复杂的联结。
- 需要存储数十 TB 乃至 PB 级的数据。
- 工作负载的数据处理量很大，要求极高的每秒输入输出操作次数（IOPS）。

### 适合 NoSQL 的数据

- 需要快速写入的点击流和日志。
- 排行榜和得分数据。
- 购物车等临时数据。
- 访问频繁的热点表。
- 元数据和查找表。

延伸阅读包括[如何支持最初的一千万用户](https://www.youtube.com/watch?v=kKjm4ehYiMs)和 [SQL 与 NoSQL 的区别](https://www.sitepoint.com/sql-vs-nosql-differences/)。

## 来源说明

译自 Donne Martin 的 [Database](https://github.com/donnemartin/system-design-primer/blob/master/README.md#database)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日。本章沿用原文所讨论的数据库版本与示例，各产品具体支持的事务、索引和缓存机制以官方页面为准。
