---
tags: [聊天服务, 在线聊天]
description: 在只支持文字消息的条件下设计在线聊天服务，明确用户管理、好友申请、私聊和群聊的基本流程，阅读用户服务、用户、会话、消息和好友请求的类定义，了解各对象保存的状态与关系。
---

## 约束和假设

假设只处理文字聊天，暂时不考虑系统扩展问题。需要支持的操作如下。

- 管理用户
    - 添加、删除和更新用户。
    - 将其他人加入好友列表。用户可以发出好友申请，接收方可以同意或拒绝。
    - 从好友列表中移除某人。
- 创建群聊
    - 邀请好友加入群聊。
    - 在群里发送消息。
- 一对一私聊
    - 邀请一位好友私聊。
    - 在私聊中发送消息。

## 参考解答

`online_chat.py` 给出了用户、会话、消息和好友申请所需的数据结构。省略号处由读者实现相应操作。

```python
from abc import ABCMeta
from enum import Enum


class UserService(object):

    def __init__(self):
        self.users_by_id = {}  # 以用户 ID 查找 User

    def add_user(self, user_id, name, pass_hash): ...
    def remove_user(self, user_id): ...
    def add_friend_request(self, from_user_id, to_user_id): ...
    def approve_friend_request(self, from_user_id, to_user_id): ...
    def reject_friend_request(self, from_user_id, to_user_id): ...


class User(object):

    def __init__(self, user_id, name, pass_hash):
        self.user_id = user_id
        self.name = name
        self.pass_hash = pass_hash
        self.friends_by_id = {}  # 以好友 ID 查找 User
        self.friend_ids_to_private_chats = {}  # 以好友 ID 查找私聊
        self.group_chats_by_id = {}  # 以会话 ID 查找 GroupChat
        self.received_friend_requests_by_friend_id = {}  # 以好友 ID 查找收到的 AddRequest
        self.sent_friend_requests_by_friend_id = {}  # 以好友 ID 查找发出的 AddRequest

    def message_user(self, friend_id, message): ...
    def message_group(self, group_id, message): ...
    def send_friend_request(self, friend_id): ...
    def receive_friend_request(self, friend_id): ...
    def approve_friend_request(self, friend_id): ...
    def reject_friend_request(self, friend_id): ...


class Chat(metaclass=ABCMeta):

    def __init__(self, chat_id):
        self.chat_id = chat_id
        self.users = []
        self.messages = []


class PrivateChat(Chat):

    def __init__(self, chat_id, first_user, second_user):
        super(PrivateChat, self).__init__(chat_id)
        self.users.append(first_user)
        self.users.append(second_user)


class GroupChat(Chat):

    def add_user(self, user): ...
    def remove_user(self, user): ...


class Message(object):

    def __init__(self, message_id, message, timestamp):
        self.message_id = message_id
        self.message = message
        self.timestamp = timestamp


class AddRequest(object):

    def __init__(self, from_user_id, to_user_id, request_status, timestamp):
        self.from_user_id = from_user_id
        self.to_user_id = to_user_id
        self.request_status = request_status
        self.timestamp = timestamp


class RequestStatus(Enum):

    UNREAD = 0
    READ = 1
    ACCEPTED = 2
    REJECTED = 3
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design an online chat](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/online_chat/online_chat.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/online_chat/online_chat.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
