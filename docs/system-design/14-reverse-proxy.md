---
description: 反向代理把内部服务集中在同一个对外入口后面。了解它怎样转发请求、隐藏后端服务器、终止 SSL 连接、压缩和缓存响应，以及只有一台应用服务器时使用反向代理的理由。
---

反向代理是一台为内部服务提供统一对外接口的 Web 服务器。它收到客户端请求后，将请求转发给有能力处理它的服务器，再把服务器的响应返回给客户端。

![客户端只与反向代理通信，代理负责联系内部服务器并返回响应](images/reverse_proxy.png){ width="421" height="161" }

图源为[维基百科的反向代理示意图](https://upload.wikimedia.org/wikipedia/commons/6/67/Reverse_proxy_h2g2bob.svg)。

## 反向代理的用途

- **提高安全性**。隐藏后端服务器的信息，阻止特定 IP 地址访问，限制每个客户端的连接数。
- **提高可扩展性和灵活性**。客户端只能看到反向代理的 IP 地址，你可以在后端增减服务器或调整配置。
- **终止 SSL 连接**。代理解密传入请求，加密服务器响应。后端服务器省去了这些计算开销，也无须逐台安装 [X.509 证书](https://en.wikipedia.org/wiki/X.509)。
- **压缩**。压缩服务器的响应。
- **缓存**。请求命中缓存时直接返回已有响应。
- **提供静态内容**。直接提供 HTML、CSS、JavaScript、图片和视频等文件。

## 负载均衡器与反向代理

有多台服务器时，[负载均衡器](13-load-balancer.md)很有用。它通常把流量分发给一组提供相同功能的服务器。

即使只有一台 Web 服务器或应用服务器，反向代理依然可以发挥前面提到的作用。

NGINX 和 HAProxy 既支持七层反向代理，也支持负载均衡。

## 使用反向代理的代价

反向代理增加了系统的复杂度。单台反向代理又会成为单点故障。为实现[故障切换](10-availability.md#故障切换)而配置多台反向代理，还会进一步增加复杂度。

## 延伸阅读

- [反向代理与负载均衡器](https://www.nginx.com/resources/glossary/reverse-proxy-vs-load-balancer/)
- [NGINX 架构](https://www.nginx.com/blog/inside-nginx-how-we-designed-for-performance-scale/)
- [HAProxy 架构指南](http://www.haproxy.org/download/1.2/doc/architecture.txt)
- [反向代理](https://en.wikipedia.org/wiki/Reverse_proxy) · [故障切换](https://en.wikipedia.org/wiki/Failover)

## 来源说明

译自 Donne Martin 的 [Reverse proxy](https://github.com/donnemartin/system-design-primer/blob/master/README.md#reverse-proxy-web-server)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，图文与产品信息以官方页面为准。
