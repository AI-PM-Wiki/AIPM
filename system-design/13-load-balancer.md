---
description: 负载均衡器将请求分发给多台服务器，帮助系统扩展并应对故障。了解常用调度策略、SSL 终止和会话保持，比较四层与七层负载均衡，并分析水平扩展对会话和数据库连接的影响。
---

负载均衡器把客户端发来的请求分配给应用服务器、数据库等计算资源，再把处理结果返回给相应的客户端。这样既可以让请求绕开异常服务器，又能防止部分资源过载，还有助于消除单点故障。

![负载均衡器把来自多个客户端的请求分配给一组服务器](images/load_balancer.png){ width="1019" height="681" }

图源为[可扩展系统的设计模式](http://horicky.blogspot.com/2010/10/scalable-system-design-patterns.html)。

## 如何分配请求

负载均衡可以通过价格较高的专用硬件实现，也可以使用 HAProxy 等软件。负载均衡器还能承担两项工作。

- **SSL 终止**。解密传入的请求，并加密服务器返回的响应。后端服务器因此省去计算开销较大的加解密操作，也无须逐台安装 [X.509 证书](https://en.wikipedia.org/wiki/X.509)。
- **会话保持**。如果 Web 应用没有自行跟踪会话，负载均衡器可以向客户端发送 Cookie，让同一个客户端的请求始终由同一个实例处理。

为了应对故障，通常会部署多台负载均衡器，配置为[主备模式](10-availability.md#主备模式)或[双活模式](10-availability.md#双活模式)。

分配流量时，可以随机选择服务器，选择当前负载最低的服务器，根据会话或 Cookie 选择，也可以采用[轮询或加权轮询](https://www.g33kinfo.com/info/round-robin-vs-weighted-round-robin-lb)。可以用来做决定的信息取决于负载均衡器工作在[第四层](#四层负载均衡)还是[第七层](#七层负载均衡)。

## 四层负载均衡

四层负载均衡器根据[传输层](19-communication.md#tcp)等提供的信息来分配请求。它通常查看数据包首部中的源 IP 地址、目的 IP 地址和端口，不读取数据包的正文。在与上游服务器之间转发数据包时，可以使用[网络地址转换（NAT）](https://web.archive.org/web/20240117134735/https://www.nginx.com/resources/glossary/layer-4-load-balancing/)。

## 七层负载均衡

七层负载均衡器可以查看[应用层](19-communication.md#http)的信息，包括首部、消息正文和 Cookie。它接收客户端的连接，读取消息，选定服务器，再与这台服务器建立连接。

例如，负载均衡器可以把视频流量转发到存放视频的服务器，把涉及用户账单等敏感信息的请求交给采取了更严格安全措施的服务器。

四层负载均衡的灵活性较低，消耗的时间和计算资源也较少。在现代通用硬件上，两种方式的性能差异有时很小。

## 水平扩展

负载均衡器还可以帮助系统通过增加机器来提高性能和可用性，这叫**水平扩展**。另一种做法叫**垂直扩展**，即给单台服务器配备更昂贵、性能更高的硬件。增加通用服务器往往更划算，可用性也更高。熟悉通用硬件的人才通常比熟悉专用企业系统的人才更容易招聘。

### 水平扩展的代价

- 复制服务器实例会增加系统的复杂性。服务器应当保持无状态，会话、头像等用户数据不宜保存在单个实例上。
- 可以把会话集中保存在 [SQL 或 NoSQL 数据库](16-database.md#sql-还是-nosql)，也可以交给 Redis、Memcached 等共享[缓存](17-cache.md)，按需要选择持久化方式。
- 上游服务器数量增加后，下游缓存和数据库等也要承担更多并发连接。

## 负载均衡器的局限

- 如果资源不足或配置不当，负载均衡器本身就可能成为性能瓶颈。
- 引入负载均衡器有助于消除单点故障，也会增加系统复杂度。
- 只部署一台负载均衡器，它就成了新的单点。部署多台则会进一步增加配置的复杂度。

## 延伸阅读

- [NGINX 架构](https://www.nginx.com/blog/inside-nginx-how-we-designed-for-performance-scale/)
- [HAProxy 架构指南](http://www.haproxy.org/download/1.2/doc/architecture.txt)
- [可扩展性与实例复制](https://web.archive.org/web/20220530193911/https://www.lecloud.net/post/7295452622/scalability-for-dummies-part-1-clones)
- [维基百科的负载均衡条目](https://en.wikipedia.org/wiki/Load_balancing_(computing))
- [四层负载均衡](https://www.nginx.com/resources/glossary/layer-4-load-balancing/) · [七层负载均衡](https://www.nginx.com/resources/glossary/layer-7-load-balancing/)
- [ELB 监听器配置](http://docs.aws.amazon.com/elasticloadbalancing/latest/classic/elb-listener-config.html)

## 来源说明

译自 Donne Martin 的 [Load balancer](https://github.com/donnemartin/system-design-primer/blob/master/README.md#load-balancer)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，配置与产品信息以官方页面为准。
