---
tags: [LRU 缓存, 最近最少使用]
description: 为 Web 查询结果设计一个容量有限的 LRU 缓存。用哈希表定位查询，用双向链表记录访问顺序，了解读取、更新和新增缓存项时怎样移动节点，以及缓存已满时如何淘汰最久未使用的记录。
---

## 约束和假设

**需要缓存什么？** Web 查询的结果。

**可以假设输入有效吗，还是需要校验？** 假设输入有效。

**可以假设所有缓存数据都能放进内存吗？** 可以。

## 参考解答

`lru_cache.py` 中的 `LinkedList` 列出了需要提供的三个操作，具体实现留给读者。

```python
class Node(object):

    def __init__(self, results):
        self.results = results
        self.prev = None
        self.next = None


class LinkedList(object):

    def __init__(self):
        self.head = None
        self.tail = None

    def move_to_front(self, node): ...
    def append_to_front(self, node): ...
    def remove_from_tail(self): ...


class Cache(object):

    def __init__(self, MAX_SIZE):
        self.MAX_SIZE = MAX_SIZE
        self.size = 0
        self.lookup = {}  # 键为查询，值为链表节点
        self.linked_list = LinkedList()

    def get(self, query):
        """从缓存中取出查询结果。

        每次访问节点，都将它移到 LRU 链表的最前面。
        """
        node = self.lookup.get(query)
        if node is None:
            return None
        self.linked_list.move_to_front(node)
        return node.results

    def set(self, results, query):
        """把给定查询的结果写入缓存。

        更新已有记录时，将它移到 LRU 链表的最前面。
        如果需要新增记录且缓存已满，就先删除最久未使用的记录。
        """
        node = self.lookup.get(query)
        if node is not None:
            # 缓存中已有这个键，更新对应的值
            node.results = results
            self.linked_list.move_to_front(node)
        else:
            # 缓存中还没有这个键
            if self.size == self.MAX_SIZE:
                # 从链表和查找表中删除最久未使用的记录
                self.lookup.pop(self.linked_list.tail.query, None)
                self.linked_list.remove_from_tail()
            else:
                self.size += 1
            # 加入新的键值对
            new_node = Node(results)
            new_node.query = query
            self.linked_list.append_to_front(new_node)
            self.lookup[query] = new_node
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design an LRU cache](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/lru_cache/lru_cache.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/lru_cache/lru_cache.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
