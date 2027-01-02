---
description: 内容分发网络通过靠近用户的代理服务器提供内容。了解 CDN 怎样降低延迟和源站负载，比较推送与拉取两种方式在更新时机、存储空间、流量和缓存过期方面的取舍。
---

内容分发网络（Content Delivery Network，CDN）由分布在全球各地的代理服务器组成。用户可以就近获取内容。CDN 通常提供 HTML、CSS、JavaScript、图片和视频等静态文件，Amazon CloudFront 等服务也支持动态内容。站点的 [DNS](11-dns.md) 解析结果会告诉客户端应该连接哪台服务器。

![使用 CDN 后，用户可以从附近的节点获取网页资源](images/cdn.jpg){ width="1000" height="555" }

图源为[为什么要使用 CDN](https://www.creative-artworks.eu/why-use-a-content-delivery-network-cdn/)。

CDN 从两方面改善性能。用户从距离自己更近的数据中心获取内容，源站也省去了处理这部分请求的工作。

## 推送式 CDN

源站上的内容一有变化，你就把新内容直接上传至 CDN，并将资源 URL 改为指向 CDN 的地址。什么时候更新、什么时候过期，都由你设置。只有新增或修改文件时才需要上传，这样传输流量很少，但会占用较多存储空间。

访问量小或内容很少更新的站点适合用推送式 CDN。内容上传一次即可，无须定期重新拉取。

## 拉取式 CDN

你把内容留在源站上，将资源 URL 改为指向 CDN。第一个用户请求某个文件时，CDN 才从源站拉取。在 CDN 缓存好这个文件之前，请求会慢一些。

[生存时间（TTL）](https://en.wikipedia.org/wiki/Time_to_live)决定了内容可以缓存多久。拉取式 CDN 节省存储空间，但如果文件到期时源站的内容还没有变化，重新拉取就会产生多余的流量。

拉取式 CDN 适合访问量大的站点。CDN 只保留近期有人请求的内容，流量分布也更均匀。

## 使用 CDN 的代价

- 流量大时，CDN 费用可能相当可观。评估时也要计入由源站自行提供这些内容所需的额外开销。
- 如果在 TTL 到期之前更新文件，用户可能仍会读到旧版本。
- 需要修改静态资源的 URL，让它们指向 CDN。

## 延伸阅读

- [全球分布式内容分发](https://figshare.com/articles/Globally_distributed_content_delivery/6605972)
- [拉取式 CDN 与推送式 CDN 的区别](https://www.geeksforgeeks.org/system-design/pull-cdn-vs-push-cdn/)
- [维基百科的内容分发网络条目](https://en.wikipedia.org/wiki/Content_delivery_network)

## 来源说明

译自 Donne Martin 的 [Content delivery network](https://github.com/donnemartin/system-design-primer/blob/master/README.md#content-delivery-network)，参见[译者与许可](22-credits.md)。查阅于 2027 年 1 月 2 日，产品信息以官方页面为准。
