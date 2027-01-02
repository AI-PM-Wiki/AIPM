---
description: 当投入的资源增加时，服务的处理能力能否按比例增长？从单个用户访问和高负载下的响应速度，理解性能问题与可扩展性问题的区别，以及数据集增大时处理能力的含义。
---

如果一个服务的**性能**能随着投入的资源成比例地增长，我们就说它具有**可扩展性**。性能提高，通常意味着能完成更多任务，也可能意味着能处理规模更大的单个任务，例如在数据集不断增长的情况下处理更多数据。[Werner Vogels 对可扩展性的解释](http://www.allthingsdistributed.com/2006/03/a_word_on_scalability.html)就提到了这两种情形。

换个角度看，观察一个用户访问系统时的表现，就能帮助我们分辨这两类问题。

- 如果系统存在**性能问题**，即使只有一个用户访问，响应速度也很慢。
- 如果系统存在**可扩展性问题**，只有一个用户访问时响应很快，负载增加后才会变慢。

## 延伸阅读

- [谈谈可扩展性](http://www.allthingsdistributed.com/2006/03/a_word_on_scalability.html)
- [可扩展性、可用性、稳定性与设计模式](http://www.slideshare.net/jboner/scalability-availability-stability-patterns/)

## 来源说明

译自 Donne Martin 的 [Performance vs scalability](https://github.com/donnemartin/system-design-primer/blob/master/README.md#performance-vs-scalability)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，资料以官方页面为准。
