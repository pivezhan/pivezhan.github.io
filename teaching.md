---
layout: default
title: Teaching
permalink: /teaching
---

# Teaching

{% assign courses = site.data.timeline | where: 'kind', 'course' | reverse %}
{% for p in courses %}
## {{ p.title }}

{% if p.code %}{{ p.code }}, {% endif %}{{ p.when }}, {{ p.role }}, {{ p.place }}

{{ p.about }} {{ p.part }}
{% if p.links %}{% for link in p.links %}[{{ link[0] }}]({{ link[1] }}){% endfor %}{% endif %}
{% endfor %}
