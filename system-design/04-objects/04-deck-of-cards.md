---
tags: [扑克牌, 二十一点]
description: 设计一副供多种游戏使用的标准扑克牌，再把通用设计扩展到二十一点。通过花色、牌、手牌和整副牌的类定义，了解人头牌和 A 的计分方式，以及怎样记录剩余牌数和发牌位置。
---

## 约束和假设

**要设计一副通用的牌，让扑克和二十一点等游戏都能使用吗？** 是的。先设计通用的牌，再扩展到二十一点。

**可以假设每副牌有四种花色、共 52 张牌，每种花色都有 2 到 10、J、Q、K 和 A 吗？** 可以。

**可以假设输入有效吗，还是需要校验？** 假设输入有效。

## 参考解答

`deck_of_cards.py` 中的 `possible_scores` 和 `shuffle` 留给读者实现。

```python
from abc import ABCMeta, abstractmethod
from enum import Enum
import sys


class Suit(Enum):

    HEART = 0
    DIAMOND = 1
    CLUBS = 2
    SPADE = 3


class Card(metaclass=ABCMeta):

    def __init__(self, value, suit):
        self.value = value
        self.suit = suit
        self.is_available = True

    @property
    @abstractmethod
    def value(self):
        pass

    @value.setter
    @abstractmethod
    def value(self, other):
        pass


class BlackJackCard(Card):

    def __init__(self, value, suit):
        super(BlackJackCard, self).__init__(value, suit)

    def is_ace(self):
        return self._value == 1

    def is_face_card(self):
        """J、Q、K 分别对应 11、12、13。"""
        return 10 < self._value <= 13

    @property
    def value(self):
        if self.is_ace():
            return 1
        elif self.is_face_card():
            return 10
        else:
            return self._value

    @value.setter
    def value(self, new_value):
        if 1 <= new_value <= 13:
            self._value = new_value
        else:
            raise ValueError('Invalid card value: {}'.format(new_value))


class Hand(object):

    def __init__(self, cards):
        self.cards = cards

    def add_card(self, card):
        self.cards.append(card)

    def score(self):
        total_value = 0
        for card in self.cards:
            total_value += card.value
        return total_value


class BlackJackHand(Hand):

    BLACKJACK = 21

    def __init__(self, cards):
        super(BlackJackHand, self).__init__(cards)

    def score(self):
        min_over = sys.maxsize
        max_under = -sys.maxsize
        for score in self.possible_scores():
            if self.BLACKJACK < score < min_over:
                min_over = score
            elif max_under < score <= self.BLACKJACK:
                max_under = score
        return max_under if max_under != -sys.maxsize else min_over

    def possible_scores(self):
        """考虑 A 的不同点数，返回所有可能的总分。"""
        ...


class Deck(object):

    def __init__(self, cards):
        self.cards = cards
        self.deal_index = 0

    def remaining_cards(self):
        return len(self.cards) - self.deal_index

    def deal_card(self):
        if self.deal_index == len(self.cards):
            return None
        card = self.cards[self.deal_index]
        card.is_available = False
        self.deal_index += 1
        return card

    def shuffle(self): ...
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design a deck of cards](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/deck_of_cards/deck_of_cards.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/deck_of_cards/deck_of_cards.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
