# Runbooks

One page per alarm: what it means, how to tell what is wrong, and what to do.

There is no shell on a node, by design ([first boot](../../deploy/firstboot/README.md)). You see
a node through its alarms, `/stats` and the public files, and you act on it in three ways: merge
a pull request that CI deploys, reboot it in the provider's control panel, or rebuild it.

| Alarm or symptom | Page |
|---|---|
| Healthchecks.io says the **feed** check is down | [Ingest stalled](ingest-stalled.md) |
