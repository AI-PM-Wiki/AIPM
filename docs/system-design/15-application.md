---
description: 分开部署 Web 层与应用层，可以独立调整各层的配置和服务器数量。以 Pinterest 为例理解微服务怎样划分职责，以及注册信息、健康检查和键值存储怎样帮助服务发现彼此。
---

把 Web 层与应用层（也称平台层）分开，就可以分别配置和扩展这两层。增加一项 API 时，你可能只需要增加应用服务器，Web 服务器的数量可以保持不变。

![Web 层将请求交给平台层，多个服务共享下方的数据存储](images/application.png){ width="1000" height="300" }

图源为[可扩展系统架构入门](http://lethain.com/introduction-to-architecting-systems-for-scale/#platform_layer)。

**单一职责原则**提倡让多个小型、自治的服务协同工作。小团队负责小服务，更容易为业务快速增长提前做准备。应用层的工作进程也可以承担[异步任务](18-async.md)。

## 微服务

[微服务](https://en.wikipedia.org/wiki/Microservices)是一组小型、模块化、可以独立部署的服务。每个服务运行在独立的进程中，通过[定义清楚的轻量级通信机制](https://smartbear.com/learn/api-design/what-are-microservices)协作，共同完成业务目标。

例如，Pinterest 可以把用户资料、关注者、动态消息、搜索和照片上传分别做成微服务。

## 服务发现

[Consul](https://www.consul.io/docs/index.html)、[etcd](https://coreos.com/etcd/docs/latest) 和 [ZooKeeper](http://www.slideshare.net/sauravhaloi/introduction-to-apache-zookeeper) 等系统会记录服务注册时提供的名称、地址和端口，帮助各个服务找到彼此。

[健康检查](https://www.consul.io/intro/getting-started/checks.html)用来确认服务是否正常，通常通过访问一个 [HTTP](19-communication.md#http) 端点来完成。Consul 和 etcd 还内置了[键值存储](16-database.md#键值存储)，适合保存配置项和其他共享数据。

## 引入应用层的代价

应用层由多个松耦合的服务组成时，架构设计、运维方式和工作流程都与单体系统有很大差异。微服务也可能让部署和运维变得更复杂。

## 延伸阅读

- [可扩展系统架构入门](http://lethain.com/introduction-to-architecting-systems-for-scale)
- [如何应对系统设计面试](http://www.puncsky.com/blog/2016-02-13-crack-the-system-design-interview)
- [面向服务的架构](https://en.wikipedia.org/wiki/Service-oriented_architecture)
- [ZooKeeper 入门](http://www.slideshare.net/sauravhaloi/introduction-to-apache-zookeeper)
- [构建微服务需要了解的知识](https://cloudncode.wordpress.com/2016/07/22/msa-getting-started/)

## 来源说明

译自 Donne Martin 的 [Application layer](https://github.com/donnemartin/system-design-primer/blob/master/README.md#application-layer)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，产品与文档以官方页面为准。
