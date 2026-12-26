---
layout: default
title: Projects
permalink: /projects
---

# Projects

{% assign projects = site.data.timeline | where: 'kind', 'project' | reverse %}
{% for p in projects %}
## {{ p.title }}

{{ p.when }}, {{ p.place }}

- **Problem**: {{ p.problem }}
- **What I built**: {{ p.did }}
- **Result**: {{ p.result }}
{% if p.links %}- **More**: {% for link in p.links %}[{{ link[0] }}]({{ link[1] }}){% unless forloop.last %}, {% endunless %}{% endfor %}{% endif %}
{% endfor %}
