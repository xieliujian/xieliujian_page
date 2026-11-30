# 文档构建说明

站点的包详情页文档与离线 CHM 帮助包，都由同一份 markdown 生成。

## 唯一数据源

xieliujian/spacetime_unity_packages 仓库中各 UPM 包的文档：

- `com.spacetime.*/README.md`
- `com.spacetime.*/readme/**/*.md`

GitHub 上照常按 markdown 阅读，仓库里不维护第二份文档内容。

## 生成物

| 路径 | 用途 |
| --- | --- |
| `spacetime/<包目录>/docs/data.js` | 包详情页「文档」页签的数据 |
| `docs/help/<包名>/` | 离线 HTML 帮助包（左侧目录 + 右侧正文） |
| `docs/help/<包名>/help.hhp` | HTML Help Workshop 工程文件 |
| `docs/help/<包名>/help.hhc` / `help.hhk` | CHM 目录树与索引 |

生成物会提交到仓库，GitHub Pages 直接读取，无需部署时构建。

## 构建

```powershell
cd tools
npm install
npm run docs                     # 拉取最新 markdown 并重新生成
npm run docs -- --only=com.spacetime.core
npm run docs -- --offline        # 只用 .cache 中已下载的 markdown
```

文档分组、页标题、源文件路径在 `tools/docs.config.json` 中维护。新增包时在
`packages` 里追加一项，再在包详情页引用生成的 `data.js` 即可。

## 编译为 .chm

本机未安装 HTML Help Workshop，仓库中提供的是可直接编译的工程。安装
HTML Help Workshop 后执行：

```powershell
hhc.exe docs\help\com.spacetime.core\help.hhp
```

生成的 `com.spacetime.core.chm` 可用 Windows 自带的 `hh.exe` 打开。未编译时，
直接双击 `docs\help\<包名>\index.html` 也能离线阅读。
