---
description: 系统设计面试中常见的安全基础包括传输和存储加密、处理用户输入、使用参数化查询和遵循最小权限原则。了解这些措施分别针对哪些风险，并查阅开发者指南、API 安全清单与 OWASP 资料。
---

安全涉及的范围很广。除非你经验丰富、有安全方面的背景，或申请的职位对安全知识有专门要求，否则面试中通常掌握以下基础知识就够了。

## 安全基础

- 数据在[传输途中](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html)和[存储时](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)都要加密。
- 检查所有用户输入及用户可以控制的参数，并根据使用场景妥善处理，防范[跨站脚本攻击（XSS）](https://en.wikipedia.org/wiki/Cross-site_scripting)和 [SQL 注入](https://en.wikipedia.org/wiki/SQL_injection)。
- 使用[参数化查询](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)防范 SQL 注入。
- 遵循[最小权限原则](https://en.wikipedia.org/wiki/Principle_of_least_privilege)，只授予完成工作所需的权限。

原作者仍在完善这一节，欢迎[参与贡献](01-guide.md#参与贡献)。

## 延伸阅读

- [API 安全检查清单](https://github.com/shieldfy/API-Security-Checklist)
- [开发者安全指南](https://github.com/FallibleInc/security-guide-for-developers)
- [OWASP 十大安全风险](https://owasp.org/www-project-top-ten/)

## 来源说明

译自 Donne Martin 的 [Security](https://github.com/donnemartin/system-design-primer/blob/master/README.md#security)，参见[译者与许可](22-credits.md)。安全实践可查阅 [OWASP 的 XSS 防护指南](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)和[授权指南](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)。查阅于 2027 年 1 月 2 日，具体措施以官方页面为准。
