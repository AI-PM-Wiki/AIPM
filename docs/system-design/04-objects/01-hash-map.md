---
tags: [哈希表, 链地址法]
description: 为整数键设计一个可以放进内存的哈希表。用取余运算找到对应的桶，用链地址法处理哈希冲突，再通过 Python 代码查看新增、更新、查询和删除键值对时怎样遍历桶内的记录。
---

## 约束和假设

**为了简化问题，可以只考虑整数键吗？** 可以。

**发生哈希冲突时，能用链地址法吗？** 可以。

**需要考虑负载因子吗？** 不需要。

**可以假设输入有效吗，还是需要校验？** 假设输入有效。

**可以假设整个哈希表都能放进内存吗？** 可以。

## 参考解答

`hash_map.py`

```python
class Item(object):

    def __init__(self, key, value):
        self.key = key
        self.value = value


class HashTable(object):

    def __init__(self, size):
        self.size = size
        self.table = [[] for _ in range(self.size)]

    def _hash_function(self, key):
        return key % self.size

    def set(self, key, value):
        hash_index = self._hash_function(key)
        for item in self.table[hash_index]:
            if item.key == key:
                item.value = value
                return
        self.table[hash_index].append(Item(key, value))

    def get(self, key):
        hash_index = self._hash_function(key)
        for item in self.table[hash_index]:
            if item.key == key:
                return item.value
        raise KeyError('Key not found')

    def remove(self, key):
        hash_index = self._hash_function(key)
        for index, item in enumerate(self.table[hash_index]):
            if item.key == key:
                del self.table[hash_index][index]
                return
        raise KeyError('Key not found')
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design a hash map](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/hash_table/hash_map.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/hash_table/hash_map.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
