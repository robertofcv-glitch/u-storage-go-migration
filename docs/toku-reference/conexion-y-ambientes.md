---
updatedAt: 2026-08-17T14:23:26.000Z
agentTools:
  projectIndex: https://docs.trytoku.com/llms.txt
---

# Conexión y ambientes

IPs, puertos y sandbox.

La API de Toku se expone en un único ambiente productivo, sobre HTTPS.

```text Base URL
https://api.trytoku.com
```

|           |       |
| :-------- | :---- |
| Protocolo | HTTPS |
| Puerto    | `443` |

## Allowlists de IP

Si tu red filtra tráfico por IP, estas son las direcciones que necesitas permitir. Son dos direcciones de tráfico distintas y cada una lleva su propia regla.

### Salida hacia la API de Toku

Direcciones de `api.trytoku.com`, para permitir las llamadas que tu sistema hace a Toku:

* `34.136.254.4`
* `34.57.239.254`

### Entrada desde los webhooks de Toku

Toku notifica los eventos desde estas direcciones. Permítelas en el endpoint que expones para recibir webhooks:

* `104.154.245.89`
* `34.172.19.54`
* `34.31.115.250`
* `35.226.213.73`
* `34.171.79.203`
* `34.67.45.238`
* `35.202.151.97`
* `136.113.249.93`
* `34.31.185.0`
* `34.68.121.33`
* `34.63.217.155`

### Proxies

Parte del tráfico de Toku sale a través de proxies. Si tu allowlist es estricta, inclúyelos también:

* `52.5.142.59`
* `34.226.132.221`
* `52.54.43.157`

### Restricciones por zona

Para integraciones con restricciones de acceso por zona geográfica, agrega además:

* `34.9.136.215`
* `34.121.34.90`