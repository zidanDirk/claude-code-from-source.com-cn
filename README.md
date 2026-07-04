# Claude Code From Source (CN)

> 从源码角度精读 Claude Code，每个章节对应一份笔记 + 一份最小可运行的 Node.js 演示代码。

## 目录结构

```
.
├── ch01-architecture-精读.md   # 整体架构
├── ch02-bootstrap-精读.md      # 启动流程 (cli → main → init → setup → launcher)
├── ch03-state-精读.md          # 两层 State 架构 + Latch
├── ch04-api-layer-精读.md      # API 层 (stream / fetch / retry / cache)
├── ch05-agent-loop-精读.md     # Agent Loop 与 stop hooks / 流式执行
├── ch06-tools-精读.md          # Tool System: 14 步 pipeline (lookup → validate → permission → execute)
└── src/                        # 对应章节的最小可运行 Node.js 演示
    ├── ch02/  ch03/  ch04/  ch05/  ch06/
```

每个 `src/ch0X/` 都是独立的 ESM 项目，进入对应目录运行 `npm start` 即可。

## 阅读顺序建议

1. `ch01-architecture-精读.md` — 鸟瞰全貌
2. `ch02-bootstrap-精读.md` — 进程怎么拉起来
3. `ch03-state-精读.md` — 状态如何流转
4. `ch04-api-layer-精读.md` — 一次模型调用内部发生了什么
5. `ch05-agent-loop-精读.md` — 完整的 agent 循环与退出条件
6. `ch06-tools-精读.md` — 40+ tool 怎么被 14 步 pipeline 驱动起来

## License

仅作为源码学习用途。
