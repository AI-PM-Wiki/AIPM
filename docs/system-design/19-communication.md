---
description: 从 OSI 七层模型理解客户端与服务器的通信过程，查阅常见 HTTP 方法的幂等性、安全性和缓存条件，比较 TCP 与 UDP 的传输保证，再用同一组用户操作对照 RPC 和 REST 的接口设计。
---

![OSI 七层模型，从物理层、数据链路层和网络层，到传输层、会话层、表示层和应用层](images/osi.jpg){ width="710" height="619" }

图源为 [OSI 七层模型](http://www.escotal.com/osilayer.html)。

## HTTP

超文本传输协议（HTTP）规定了客户端和服务器之间如何编码和传输数据。客户端发出请求，服务器在响应中返回相关内容，并说明请求的处理状态。

HTTP 消息包含理解这条消息所需的信息。因此，请求与响应可以经过多个中间路由器和服务器，由它们完成[负载均衡](13-load-balancer.md)、[缓存](17-cache.md)、加密和压缩等工作。

一个基本的 HTTP 请求包含一个动词（方法）和一个资源（端点）。常用方法如下。

| 方法 | 用途 | 幂等 | 安全 | 响应可缓存 |
| --- | --- | :---: | :---: | --- |
| GET | 读取资源 | 是 | 是 | 是 |
| POST | 创建资源或触发数据处理流程 | 否 | 否 | 响应中有明确的保鲜信息时可以 |
| PUT | 创建或替换资源 | 是 | 否 | 否 |
| PATCH | 局部更新资源 | 否 | 否 | 响应中有明确的保鲜信息时可以 |
| DELETE | 删除资源 | 是 | 否 | 否 |

**幂等**指多次执行同一个请求，对服务器产生的预期效果与只执行一次相同。

HTTP 位于应用层，依赖 [TCP](#tcp)、[UDP](#udp) 等底层协议传输数据。

### HTTP 延伸阅读

- [什么是 HTTP？](https://www.nginx.com/resources/glossary/http/)
- [HTTP 与 TCP 的区别](https://www.quora.com/What-is-the-difference-between-HTTP-protocol-and-TCP-protocol)
- [PUT 与 PATCH 的区别](https://laracasts.com/discuss/channels/general-discussion/whats-the-differences-between-put-and-patch?page=1)

## TCP

![TCP 通过序列号、确认和重传保证接收端按顺序得到数据](images/tcp.jpg){ width="495" height="188" }

图源为[怎样制作多人游戏](http://www.wildbunny.co.uk/blog/2012/10/09/how-to-make-a-multi-player-game-part-1/)。

传输控制协议（TCP）是在 [IP 网络](https://en.wikipedia.org/wiki/Internet_Protocol)上运行的面向连接的协议。通信双方通过[握手](https://en.wikipedia.org/wiki/Handshaking)建立连接，在通信结束时交换控制消息关闭连接。为了让接收方按发送顺序取得完整数据，TCP 使用了两组机制。

- 为数据段设置序列号和[校验和](https://en.wikipedia.org/wiki/Transmission_Control_Protocol#Checksum_computation)。
- 使用[确认消息](https://en.wikipedia.org/wiki/Acknowledgement_(data_networks))和自动重传。

如果没有收到预期的确认，发送方会重传。多次超时后，连接可能中断。TCP 还提供[流量控制](https://en.wikipedia.org/wiki/Flow_control_(data))和[拥塞控制](https://en.wikipedia.org/wiki/Network_congestion#Congestion_control)。这些机制会带来延迟，传输效率通常也低于 UDP。

为了维持高吞吐量，Web 服务器可能同时保持大量 TCP 连接，这会占用很多内存。例如，Web 服务器的各个线程与一台 [Memcached](https://memcached.org/) 服务器建立大量连接，开销就会很高。[连接池](https://en.wikipedia.org/wiki/Connection_pool)可以缓解这个问题，场景合适时也可以考虑 UDP。

TCP 适合对可靠性要求高、对时间没那么敏感的应用。常见例子有 Web 服务器、数据库通信、SMTP、FTP 和 SSH。

如果需要完整无损地收到所有数据，或者希望传输协议自动估计并尽量利用网络可用的吞吐能力，适合使用 TCP。

## UDP

![UDP 逐个发送数据报，接收端可能遇到乱序或丢包](images/udp.jpg){ width="495" height="173" }

图源为[怎样制作多人游戏](http://www.wildbunny.co.uk/blog/2012/10/09/how-to-make-a-multi-player-game-part-1/)。

用户数据报协议（UDP）无须建立连接，按单个数据报传输，保留消息边界。数据报可能乱序到达，也可能丢失。UDP 本身不提供拥塞控制，省去了 TCP 的多种保证机制，通常也就更高效。

UDP 可以通过广播把数据报发送给子网内的所有设备。这对 [DHCP](https://en.wikipedia.org/wiki/Dynamic_Host_Configuration_Protocol) 很有用。客户端此时还没有获得 IP 地址，无法像平时那样用 TCP 建立连接。

UDP 的可靠性较低，但适合网络电话、视频聊天、流媒体和实时多人游戏等场景。有以下需求时，可以优先考虑 UDP。

- 尽可能降低延迟。
- 数据迟到造成的影响比丢失还大。
- 希望自己实现纠错机制。

### TCP 与 UDP 延伸阅读

- [游戏编程中的网络通信](https://gafferongames.com/post/udp_vs_tcp/)
- [TCP 与 UDP 的关键区别](http://www.cyberciti.biz/faq/key-differences-between-tcp-and-udp-protocols/) · [TCP 与 UDP 有何不同？](http://stackoverflow.com/questions/5970383/difference-between-tcp-and-udp)
- [传输控制协议](https://en.wikipedia.org/wiki/Transmission_Control_Protocol) · [用户数据报协议](https://en.wikipedia.org/wiki/User_Datagram_Protocol)
- [Facebook 如何扩展 Memcache](http://www.cs.bu.edu/~jappavoo/jappavoo.github.com/451/papers/memcache-fb.pdf)

## RPC

![客户端存根打包调用信息，经通信模块发送到服务端，服务端存根解包后调用对应的过程](images/rpc.png){ width="762" height="294" }

图源为[如何应对系统设计面试](http://www.puncsky.com/blog/2016-02-13-crack-the-system-design-interview)。

远程过程调用（RPC）让客户端发起一个在其他地址空间中执行的过程，通常运行在远端服务器上。调用代码写起来很像本地过程调用，底层封装了客户端与服务器之间的通信过程。远程调用通常更慢，可靠性也较低，所以有必要区分本地调用与远程调用。常见的相关技术包括 [Protobuf](https://developers.google.com/protocol-buffers/)、[Thrift](https://thrift.apache.org/) 和 [Avro](https://avro.apache.org/docs/current/)。

RPC 采用请求与响应的方式通信。

1. **客户端程序**调用客户端存根。和本地过程调用一样，参数被压入调用栈。
2. **客户端存根**将过程 ID 和参数打包成请求消息。
3. **客户端通信模块**通过操作系统把消息发送给服务器。
4. **服务端通信模块**通过操作系统将收到的数据包交给服务端存根。
5. **服务端存根**解包，根据过程 ID 找到相应过程，传入参数并调用。
6. 服务器按相反的顺序把结果传回客户端。

以下是两次 RPC 调用的例子。

```http
GET /someoperation?data=anId

POST /anotheroperation

{
  "data": "anId",
  "anotherdata": "another value"
}
```

RPC 对外提供的是操作。内部通信常出于性能考虑采用 RPC，因为可以针对具体场景定制原生调用。

在以下情况下，可以选择原生程序库，也就是 SDK。

- 已经明确目标平台。
- 希望控制调用方怎样访问你的业务逻辑。
- 希望控制调用程序库时如何处理错误。
- 最关心性能和最终用户体验。

公开的 API 更常采用遵循 [REST](#rest) 的 HTTP 接口。

### RPC 的局限

- 客户端与服务的实现紧密耦合。
- 每增加一种操作或用例，都需要定义新的 API。
- 调试远程调用可能比较困难。
- 现有技术未必能直接使用。例如，要让 [Squid](http://www.squid-cache.org/) 等缓存服务器[正确缓存 RPC 调用结果](https://web.archive.org/web/20170608193645/http://etherealbits.com/2012/12/debunking-the-myths-of-rpc-rest/)，可能还要做额外的工作。

## REST

表述性状态转移（REST）是一种采用客户端与服务器模型的架构风格。客户端操作一组由服务器管理的资源。服务器提供资源的表示，以及修改资源或获取新表示的操作。通信应当无状态，并明确响应能否缓存。

RESTful 接口有四个特点。

- **标识资源**。在 HTTP 中，用同一个 URI 标识同一资源，无论执行什么操作。
- **通过表示操作资源**。使用 HTTP 方法、首部和消息体。
- **错误消息能说明自身含义**。直接使用 HTTP 状态码表达处理结果。
- **通过超媒体引导后续操作（[HATEOAS](http://restcookbook.com/Basics/hateoas/)）**。以 HTTP 的 HTML 界面为例，用户应该可以在浏览器里沿着链接访问整个服务。

以下是两次 REST 调用的例子。

```http
GET /someresources/anId

PUT /someresources/anId

{"anotherdata": "another value"}
```

REST 以数据为中心，减少了客户端和服务器之间的耦合，常用于公开的 HTTP API。REST 用统一的方式通过 URI 提供资源，通过[首部描述资源的表示](https://github.com/for-GET/know-your-http-well/blob/master/headers.md)，通过 GET、POST、PUT、DELETE 和 PATCH 等方法执行操作。无状态的特点使 REST 很适合[水平扩展](13-load-balancer.md#水平扩展)和分区。

### REST 的局限

- 有些资源很难组织成简单的层次结构。例如，要返回过去一小时内更新过、又匹配某组事件的全部记录，只用一条路径很难说清楚。可能要组合使用 URI 路径、查询参数，甚至请求体。
- 常用的几个 HTTP 方法未必能自然地表达所有操作，例如把过期文档移动到归档文件夹。
- 获取多层嵌套的复杂资源时，为了展示一个页面，客户端和服务器可能需要往返多次。比如阅读一篇博客文章，还要取回相关评论。网络状况不断变化的移动应用尤其不希望出现这样的往返。
- API 响应中的字段可能随时间增加。旧客户端会连同用不上的字段一起接收，传输的数据量随之增长，延迟也会上升。

## RPC 与 REST 调用对照

| 操作 | RPC | REST |
| --- | --- | --- |
| 注册 | `POST /signup` | `POST /persons` |
| 注销账号 | `POST /resign`<br>`{"personid": "1234"}` | `DELETE /persons/1234` |
| 读取用户信息 | `GET /readPerson?personid=1234` | `GET /persons/1234` |
| 读取用户的物品列表 | `GET /readUsersItemsList?personid=1234` | `GET /persons/1234/items` |
| 向列表添加物品 | `POST /addItemToUsersItemsList`<br>`{"personid": "1234", "itemid": "456"}` | `POST /persons/1234/items`<br>`{"itemid": "456"}` |
| 更新物品 | `POST /modifyItem`<br>`{"itemid": "456", "key": "value"}` | `PUT /items/456`<br>`{"key": "value"}` |
| 删除物品 | `POST /removeItem`<br>`{"itemid": "456"}` | `DELETE /items/456` |

表格出自 [API Handyman 对 REST 与 RPC 的比较](https://apihandyman.io/do-you-really-know-why-you-prefer-rest-over-rpc/)。

### REST 与 RPC 延伸阅读

- [为什么更喜欢 REST？](https://apihandyman.io/do-you-really-know-why-you-prefer-rest-over-rpc/)
- [什么时候更适合使用 RPC？](http://programmers.stackexchange.com/a/181186)
- [REST 与 JSON-RPC](http://stackoverflow.com/questions/15056878/rest-vs-json-rpc)
- [澄清对 RPC 和 REST 的常见误解](https://web.archive.org/web/20170608193645/http://etherealbits.com/2012/12/debunking-the-myths-of-rpc-rest/)
- [使用 REST 有哪些局限？](https://www.quora.com/What-are-the-drawbacks-of-using-RESTful-APIs)
- [如何应对系统设计面试](http://www.puncsky.com/blog/2016-02-13-crack-the-system-design-interview)
- [Facebook 的 Thrift](https://code.facebook.com/posts/1468950976659943/)
- [为什么内部通信也采用 REST？](http://arstechnica.com/civis/viewtopic.php?t=1190508)

## 来源说明

译自 Donne Martin 的 [Communication](https://github.com/donnemartin/system-design-primer/blob/master/README.md#communication)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，协议与实现以官方页面为准。
