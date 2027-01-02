---
tags: [呼叫中心, 来电分派]
description: 为有接线员、主管和总监三个职级的呼叫中心设计来电分派流程，讨论无人接听、当前接听人无力处理和所有人都在忙时怎么办，并用 Python 表示员工、来电状态和等待队列。
---

## 约束和假设

**呼叫中心有哪些职级？** 接线员、主管和总监。

**来电一开始都交给接线员吗？** 是的。

**没有空闲的接线员，或接线员无法处理时，来电会转给主管吗？** 会。

**没有空闲的主管，或主管无法处理时，会继续转给总监吗？** 会。

**可以假设总监有能力处理所有来电吗？** 可以。

**如果没人能接听呢？** 来电进入队列等待。

**需要让 VIP 用户优先接通吗？** 不需要。

**可以假设输入有效吗，还是需要校验？** 假设输入有效。

## 参考解答

`call_center.py` 中的来电完成通知、升级通知和队列调度方法由读者实现。

```python
from abc import ABCMeta, abstractmethod
from collections import deque
from enum import Enum


class Rank(Enum):

    OPERATOR = 0
    SUPERVISOR = 1
    DIRECTOR = 2


class Employee(metaclass=ABCMeta):

    def __init__(self, employee_id, name, rank, call_center):
        self.employee_id = employee_id
        self.name = name
        self.rank = rank
        self.call = None
        self.call_center = call_center

    def take_call(self, call):
        """假设员工接听来电时总会成功。"""
        self.call = call
        self.call.employee = self
        self.call.state = CallState.IN_PROGRESS

    def complete_call(self):
        self.call.state = CallState.COMPLETE
        self.call_center.notify_call_completed(self.call)

    @abstractmethod
    def escalate_call(self):
        pass

    def _escalate_call(self):
        self.call.state = CallState.READY
        call = self.call
        self.call = None
        self.call_center.notify_call_escalated(call)


class Operator(Employee):

    def __init__(self, employee_id, name, call_center):
        super(Operator, self).__init__(employee_id, name, Rank.OPERATOR, call_center)

    def escalate_call(self):
        self.call.rank = Rank.SUPERVISOR
        self._escalate_call()


class Supervisor(Employee):

    def __init__(self, employee_id, name, call_center):
        super(Supervisor, self).__init__(employee_id, name, Rank.SUPERVISOR, call_center)

    def escalate_call(self):
        self.call.rank = Rank.DIRECTOR
        self._escalate_call()


class Director(Employee):

    def __init__(self, employee_id, name, call_center):
        super(Director, self).__init__(employee_id, name, Rank.DIRECTOR, call_center)

    def escalate_call(self):
        raise NotImplementedError('Directors must be able to handle any call')


class CallState(Enum):

    READY = 0
    IN_PROGRESS = 1
    COMPLETE = 2


class Call(object):

    def __init__(self, rank):
        self.state = CallState.READY
        self.rank = rank
        self.employee = None


class CallCenter(object):

    def __init__(self, operators, supervisors, directors):
        self.operators = operators
        self.supervisors = supervisors
        self.directors = directors
        self.queued_calls = deque()

    def dispatch_call(self, call):
        if call.rank not in (Rank.OPERATOR, Rank.SUPERVISOR, Rank.DIRECTOR):
            raise ValueError('Invalid call rank: {}'.format(call.rank))
        employee = None
        if call.rank == Rank.OPERATOR:
            employee = self._dispatch_call(call, self.operators)
        if call.rank == Rank.SUPERVISOR or (call.rank == Rank.OPERATOR and employee is None):
            employee = self._dispatch_call(call, self.supervisors)
        if call.rank == Rank.DIRECTOR or employee is None:
            employee = self._dispatch_call(call, self.directors)
        if employee is None:
            self.queued_calls.append(call)

    def _dispatch_call(self, call, employees):
        for employee in employees:
            if employee.call is None:
                employee.take_call(call)
                return employee
        return None

    def notify_call_escalated(self, call): ...
    def notify_call_completed(self, call): ...
    def dispatch_queued_call_to_newly_freed_employee(self, call, employee): ...
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design a call center](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/call_center/call_center.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/call_center/call_center.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
