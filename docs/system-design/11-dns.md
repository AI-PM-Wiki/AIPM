---
description: 浏览器怎样把域名解析为 IP 地址？了解 DNS 的层次结构、缓存与生存时间，区分 NS、MX、A 和 CNAME 记录，并学习按权重、网络延迟和地理位置分配流量的方式。
---

域名系统（Domain Name System，DNS）负责把 `www.example.com` 这样的域名解析为 IP 地址。

![DNS 查询沿域名层级找到负责该域名的服务器，再把解析结果返回给客户端](images/dns.jpg){ width="638" height="449" }

图源为 [DNS 安全介绍](http://www.slideshare.net/srikrupa5/dns-security-presentation-issa)。

## 域名解析与缓存

DNS 采用分层结构，最上层只有少数根服务器。查询域名时，路由器或互联网服务提供商（ISP）会告诉你应该联系哪些 DNS 服务器。

下层的 DNS 服务器会缓存域名与地址之间的映射。更新需要时间才能传播开来，因此读到的映射有可能已经过时。浏览器和操作系统也可以缓存 DNS 查询结果，缓存多久取决于[生存时间（TTL）](https://en.wikipedia.org/wiki/Time_to_live)。

## 常见记录

| 记录 | 用途 |
| --- | --- |
| NS（Name Server） | 指定负责解析某个域名或子域名的 DNS 服务器 |
| MX（Mail Exchange） | 指定接收邮件的服务器 |
| A（Address） | 把域名指向 IPv4 地址 |
| CNAME（Canonical Name） | 把一个名称指向另一个名称，例如让 `www.example.com` 指向 `example.com`。目标名称可以再经 CNAME 解析，最终找到地址记录 |

## 用 DNS 分配流量

[Cloudflare](https://www.cloudflare.com/dns/) 和 [Route 53](https://aws.amazon.com/route53/) 等平台提供托管 DNS 服务。一些服务还支持多种路由策略。

- [加权轮询](https://www.jscape.com/blog/load-balancing-algorithms)。让正在维护的服务器暂停接收流量，在规模不同的集群间分配请求，或开展 A/B 测试。
- [根据延迟选择路由](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-latency.html)。
- [根据地理位置选择路由](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-geo.html)。

## 使用 DNS 的代价

- 查询 DNS 服务器会引入少量延迟，缓存可以减轻这种影响。
- 管理 DNS 服务器可能很复杂。通常由[政府机构、互联网服务提供商和大型公司](http://superuser.com/questions/472695/who-controls-the-dns-servers/472729)负责管理。
- DNS 服务也会遭受攻击。原文引用的 [Dyn 遭遇 DDoS 攻击事件](http://dyn.com/blog/dyn-analysis-summary-of-friday-october-21-attack/)中，许多用户无法通过域名访问 Twitter 等网站，除非知道相应的 IP 地址。

## 延伸阅读

- [DNS 架构](https://technet.microsoft.com/en-us/library/dd197427(v=ws.10).aspx)
- [维基百科的域名系统条目](https://en.wikipedia.org/wiki/Domain_Name_System)
- [DNSimple 的 DNS 文章](https://support.dnsimple.com/categories/dns/)

## 来源说明

译自 Donne Martin 的 [Domain name system](https://github.com/donnemartin/system-design-primer/blob/master/README.md#domain-name-system)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，服务配置以官方页面为准。
