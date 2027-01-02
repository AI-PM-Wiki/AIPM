---
description: 把耗时操作交给后台进程，可以缩短用户等待响应的时间。通过发布推文的例子了解消息队列和任务队列怎样协作，以及请求积压时怎样利用背压、HTTP 503 和指数退避控制负载。
---

有些操作如果在处理请求时当场执行，会让用户等很久。把这些工作交给异步流程，就能缩短请求的响应时间。还可以提前完成耗时的工作，例如定期汇总数据。

![应用把工作放入队列，后台进程取出任务，处理后更新数据](images/async.png){ width="1000" height="228" }

图源为[可扩展系统架构入门](http://lethain.com/introduction-to-architecting-systems-for-scale/#platform_layer)。

## 消息队列

消息队列负责接收、保存和传递消息。如果某项操作当场执行太慢，可以采用这样的流程。

1. 应用把作业发布到队列，向用户说明作业当前的状态。
2. 工作进程从队列取出作业，进行处理，完成后发出通知。

作业在后台进行，用户可以继续操作。与此同时，客户端可以提前做少量处理，让用户立即看到结果。例如你刚发布一条推文，它就可以出现在自己的时间线上。至于[把推文送到所有关注者的时间线](03-cases/02-twitter.md#用户发布推文)，可能还需要一些时间。

- [**Redis**](https://redis.io/) 适合充当简单的消息代理，但消息可能丢失。
- [**RabbitMQ**](https://www.rabbitmq.com/) 很受欢迎，采用它需要适应 AMQP 协议并自行管理节点。
- [**Amazon SQS**](https://aws.amazon.com/sqs/) 提供托管服务，延迟有时较高，同一条消息也可能被投递两次。

## 任务队列

任务队列接收任务及相关数据，执行任务，再传递结果。它可以支持定时调度，适合在后台运行计算密集型作业。

[Celery](https://docs.celeryproject.org/en/stable/) 支持任务调度，主要面向 Python。

## 背压

队列持续增长，积压的内容就可能超出内存容量。这会造成缓存未命中，触发磁盘读取，处理速度也就更慢。

可以用[背压（Back pressure）](http://mechanical-sympathy.blogspot.com/2012/05/apply-back-pressure-when-overloaded.html)限制队列长度，让已经进入队列的作业保持较高的吞吐量和良好的响应时间。队列一满，服务器就向客户端返回「服务器繁忙」或 HTTP 503 状态码。客户端稍后再试，也可以采用[指数退避](https://en.wikipedia.org/wiki/Exponential_backoff)逐次延长重试间隔。

## 异步处理的局限

对于简单计算和实时工作流程，同步执行有时更合适。引入队列本身也可能增加延迟和系统复杂度。

## 延伸阅读

- [一切都与数字有关](https://www.youtube.com/watch?v=1KRYH75wgy4)
- [过载时应用背压](http://mechanical-sympathy.blogspot.com/2012/05/apply-back-pressure-when-overloaded.html)
- [利特尔法则](https://en.wikipedia.org/wiki/Little%27s_law)
- [消息队列与任务队列有何区别？](https://www.quora.com/What-is-the-difference-between-a-message-queue-and-a-task-queue-Why-would-a-task-queue-require-a-message-broker-like-RabbitMQ-Redis-Celery-or-IronMQ-to-function)

## 来源说明

译自 Donne Martin 的 [Asynchronism](https://github.com/donnemartin/system-design-primer/blob/master/README.md#asynchronism)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，消息投递保证与产品配置以官方页面为准。
