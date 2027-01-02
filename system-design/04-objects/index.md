---
description: 用六道面向对象设计面试题练习怎样确定约束、划分类的职责并组织对象之间的关系，阅读哈希表、LRU 缓存、呼叫中心、扑克牌、停车场和聊天服务的 Python 参考设计。
---

这些面向对象设计面试题给出了提问示例、约束和参考代码。原作者将解答写在 Jupyter Notebook 中，每道题都可以在本站阅读，也可以打开原始笔记本。

| 面试题 | 参考解答 |
| --- | --- |
| 设计哈希表 | [用链地址法处理冲突](01-hash-map.md) |
| 设计最近最少使用（LRU）缓存 | [用哈希表和双向链表管理查询结果](02-lru-cache.md) |
| 设计呼叫中心 | [分派来电、升级处理和排队](03-call-center.md) |
| 设计一副扑克牌 | [从通用扑克牌扩展到二十一点](04-deck-of-cards.md) |
| 设计停车场 | [为不同车型分配车位](05-parking-lot.md) |
| 设计聊天服务 | [管理好友、私聊和群聊](06-online-chat.md) |
| 设计环形数组 | [待贡献解答](../01-guide.md#参与贡献) |
| 增加一道面向对象设计题 | [参与贡献](../01-guide.md#参与贡献) |

!!! note "阅读代码"
    原作者仍在完善这一组练习。代码中的 `...` 表示作者留给读者实现的部分。笔记本使用 `%%writefile` 把代码保存为 Python 文件，本站把相应的文件名列在代码前。

## 来源说明

译自 Donne Martin 的 [Object-oriented design interview questions with solutions](https://github.com/donnemartin/system-design-primer/blob/master/README.md#object-oriented-design-interview-questions-with-solutions) 和[原始笔记本](https://github.com/donnemartin/system-design-primer/tree/master/solutions/object_oriented_design)，参见[译者与许可](../22-credits.md)。查阅于 2027 年 1 月 2 日，题目进展以官方页面为准。
