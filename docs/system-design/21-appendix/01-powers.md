---
description: 用 2 的常见整数次幂估算数据量和内存容量。表中列出从 2 的 7 次方到 40 次方的常用数值，对照精确结果、十进制近似值和对应的字节数，便于在系统设计面试中手算。
---

| 指数 n | 2ⁿ 的精确值 | 近似值 | 按字节计 |
| ---: | ---: | ---: | ---: |
| 7 | 128 | | 128 B |
| 8 | 256 | | 256 B |
| 10 | 1,024 | 1 千 | 1 KB |
| 16 | 65,536 | | 64 KB |
| 20 | 1,048,576 | 100 万 | 1 MB |
| 30 | 1,073,741,824 | 10 亿 | 1 GB |
| 32 | 4,294,967,296 | | 4 GB |
| 40 | 1,099,511,627,776 | 1 万亿 | 1 TB |

表中沿用原文的二进制换算习惯，1 KB 按 1,024 字节计算。

## 延伸阅读

- [2 的幂](https://en.wikipedia.org/wiki/Power_of_two)

## 来源说明

译自 Donne Martin 的 [Powers of two table](https://github.com/donnemartin/system-design-primer/blob/master/README.md#powers-of-two-table)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，原表以官方页面为准。
