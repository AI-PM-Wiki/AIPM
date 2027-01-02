---
tags: [短链接, 短网址, Pastebin, Bitly]
description: 为 Pastebin 设计匿名文本分享服务，从每月一千万次写入估算三年的存储需求，讨论七位短链接的生成与查重、数据库索引、对象存储、按月统计访问量和清理过期文本的流程。
---

设计 Bitly 也是一道类似的题。Pastebin 需要保存用户提交的文本，Bitly 需要保存缩短前的完整 URL。

--8<-- "docs/system-design/03-cases/.shared.inc:scope"

### 用例

- 匿名用户输入一段文本，得到一个随机生成的链接。
    - 默认永不过期。
    - 用户可以自行设置有效期。
- 用户打开链接，查看对应的文本。
- 服务按月统计各页面的访问量。
- 服务删除过期的文本。
- 服务需要具备高可用性。

### 本题不涉及的功能

- 注册账号、验证电子邮件地址。
- 登录账号、编辑已有文档。
- 设置内容的可见范围。
- 自定义短链接。

### 约束和假设

访问流量分布不均，打开短链接要快。只允许提交纯文本，页面访问统计无须实时更新。

假设有 1,000 万用户，每月写入 1,000 万条文本，读取 1 亿次，读写比为 10∶1。

### 估算用量

**和面试官确认是否需要当场估算用量。**

| 每条记录的组成 | 大小 |
| --- | ---: |
| 文本内容 | 1 KB |
| `shortlink` | 7 字节 |
| `expiration_length_in_minutes` | 4 字节 |
| `created_at` | 5 字节 |
| `paste_path` | 255 字节 |
| 合计 | 约 1.27 KB |

假设绝大部分写入都创建新文本，只有少量更新已有内容。

- 每月新增 1.27 KB × 1,000 万，约 **12.7 GB**。
- 三年新增约 **450 GB**，产生 **3.6 亿个短链接**。
- 平均每秒写入 4 条文本、处理 40 次读取请求。

--8<-- "docs/system-design/03-cases/.shared.inc:rates"

## 第二步，提出总体设计

画出所有重要组件和它们之间的连接。

![初始架构中，Web 服务器把读写请求分别交给 API 服务，数据库保存短链接和路径，对象存储保存正文](images/pastebin_basic.png){ width="790" height="888" }

## 第三步，设计核心组件

### 用户输入文本，获得随机链接

可以把[关系型数据库](../16-database.md#关系型数据库管理系统)当成一张大哈希表，用生成的 URL 找到保存文本的文件服务器和文件路径。

如果不想自己管理文件服务器，可以使用 Amazon S3 这样的托管**对象存储**，也可以使用 [NoSQL 文档存储](../16-database.md#文档存储)。

短链接与路径的映射也可以交给 [NoSQL 键值存储](../16-database.md#键值存储)。面试时要讨论[选择 SQL 或 NoSQL 的取舍](../16-database.md#sql-还是-nosql)。这里采用关系型数据库。

1. **客户端**把创建文本的请求发给充当[反向代理](../14-reverse-proxy.md)的 **Web 服务器**。
2. **Web 服务器**把请求转发给**写入 API 服务器**。
3. **写入 API 服务器**生成唯一的 URL。
    - 查询 SQL 数据库，检查该 URL 是否已经存在。发生重复就重新生成。
    - 如果将来支持自定义 URL，也可以用用户提交的值，同样需要查重。
4. 写入 API 将记录保存到 SQL 数据库的 `pastes` 表，将文本正文保存到对象存储，最后返回 URL。

**和面试官确认需要写多少代码。** `pastes` 表可以采用以下结构。

```sql
CREATE TABLE pastes (
    shortlink CHAR(7) NOT NULL,
    expiration_length_in_minutes INT NOT NULL,
    created_at DATETIME NOT NULL,
    paste_path VARCHAR(255) NOT NULL,
    PRIMARY KEY (shortlink)
);
CREATE INDEX pastes_created_at ON pastes (created_at);
```

把 `shortlink` 设为主键，数据库就可以通过[索引](../16-database.md#选择合适的索引)保证唯一性。在 `created_at` 上再建一个索引，既有助于让常用数据留在内存里，又能让相关查找以对数级时间完成，省去全表扫描。

按本题采用的[延迟估算](../21-appendix/02-latency.md)，从主存顺序读取 1 MB 大约需要 250 微秒，从 SSD 读取约需 4 倍的时间，从机械磁盘读取约需 80 倍的时间。

#### 生成短链接

1. 把用户的 IP 地址和时间戳组合起来，计算 [MD5](https://en.wikipedia.org/wiki/MD5) 哈希值。MD5 是一种常用的哈希函数，输出 128 位的值。本例假设这些值分布均匀。也可以对随机生成的数据计算 MD5。
2. 对哈希值进行 [Base62 编码](https://www.kerstner.at/2012/07/shortening-strings-using-base-62-encoding/)。它只使用 `[a-zA-Z0-9]`，放在 URL 中无须转义特殊字符。相同输入得到相同的哈希值，Base62 编码也不涉及随机性。另一种常用编码 Base64 包含 `+` 和 `/`，放进 URL 时需要额外处理。
3. 取输出的前 7 个字符。七位短码共有 62⁷ 种可能，足以容纳三年内预计产生的 3.6 亿个短链接。

下面是 [Base62 编码的伪代码](http://stackoverflow.com/questions/742013/how-to-code-a-url-shortener)。逐位转换的时间复杂度为 O(k)，k 是转换的位数。本题取 7 位作为短码。

```python
def base_encode(num, base=62):
    digits = []
    while num > 0:
        remainder = modulo(num, base)
        digits.push(remainder)
        num = divide(num, base)
    return digits.reverse()
```

```python
url = base_encode(md5(ip_address + timestamp))[:URL_LENGTH]
```

#### 创建文本的 API

对外提供 [REST API](../19-communication.md#rest)。例如，创建一条有效期为 60 分钟的文本。

```bash
curl -X POST --data '{"expiration_length_in_minutes": "60", "paste_contents": "Hello World!"}' https://pastebin.com/api/v1/paste
```

服务返回短码。

```json
{
    "shortlink": "foobar"
}
```

内部通信可以使用[远程过程调用（RPC）](../19-communication.md#rpc)。

### 用户打开链接，查看文本

1. **客户端**向 **Web 服务器**请求文本。
2. **Web 服务器**将请求转发给**读取 API 服务器**。
3. **读取 API 服务器**在 SQL 数据库里查找短链接。找到后，从对象存储中取回正文。找不到就向用户返回错误信息。

读取请求示例

```bash
curl 'https://pastebin.com/api/v1/paste?shortlink=foobar'
```

响应中包含正文、创建时间和有效期。

```json
{
    "paste_contents": "Hello World!",
    "created_at": "YYYY-MM-DD HH:MM:SS",
    "expiration_length_in_minutes": "60"
}
```

### 服务统计页面访问量

本题无须实时分析。对 Web 服务器的日志运行一次 [MapReduce](../21-appendix/04-architectures.md#数据处理)，就能按月统计每个页面的访问次数。和面试官确认需要写多少代码。

```python
class HitCounts(MRJob):

    def extract_url(self, line):
        """从一行日志中提取生成的 URL。"""
        ...

    def extract_year_month(self, line):
        """返回时间戳中的年份和月份。"""
        ...

    def mapper(self, _, line):
        """逐行处理日志，提取并转换相关记录，输出形如以下内容的键值对。

        (2016-01, url0), 1
        (2016-01, url0), 1
        (2016-01, url1), 1
        """
        url = self.extract_url(line)
        period = self.extract_year_month(line)
        yield (period, url), 1

    def reducer(self, key, values):
        """对每个键对应的值求和。

        (2016-01, url0), 2
        (2016-01, url1), 1
        """
        yield key, sum(values)
```

### 服务删除过期文本

扫描 SQL 数据库，找出到期时间早于当前时间的记录。从表中删除这些记录，或者将它们标记为已过期。

## 第四步，扩展系统

根据给定的约束找出并解决瓶颈。

![扩展后由 CDN、负载均衡器、读写服务、内存缓存、SQL 副本和分析数据库分担负载](images/pastebin.png){ width="936" height="1360" }

--8<-- "docs/system-design/03-cases/.shared.inc:scale"

--8<-- "docs/system-design/03-cases/.shared.inc:sql-design"

**分析数据库**可以选用 Amazon Redshift 或 Google BigQuery 等数据仓库。每月新增 12.7 GB 内容，Amazon S3 这样的**对象存储**足以应付。

平均每秒读取 40 次，峰值还会更高。热门内容交给**内存缓存**处理，既能减轻数据库负担，又能应对流量分布不均和突然增加。只要 SQL 只读副本没有忙于重放写入，就应该能应付缓存未命中的读取请求。

平均每秒新增 4 条文本，峰值更高，一组 SQL 主从库应该可以承担。如果写入压力超出了它的处理能力，还可以考虑[按功能分库](../16-database.md#按功能分库)、[分片](../16-database.md#分片)、[反规范化](../16-database.md#反规范化)和 [SQL 调优](../16-database.md#sql-调优)。

也可以考虑把一部分数据迁移到 **NoSQL 数据库**。

## 进一步讨论

根据题目范围和剩余时间，选择以下话题深入讨论。

--8<-- "docs/system-design/03-cases/.shared.inc:discussion"

## 来源说明

译自 Donne Martin 的 [Design Pastebin.com (or Bit.ly)](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/pastebin/README.md)，参考[简体中文译本](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/pastebin/README-zh-Hans.md)。[配套代码](https://github.com/donnemartin/system-design-primer/blob/master/solutions/system_design/pastebin/pastebin.py)和[译者与许可](../22-credits.md)可供核对。查阅于 2027 年 1 月 2 日。数字和 API 用作面试假设，实际服务以官方页面为准。
