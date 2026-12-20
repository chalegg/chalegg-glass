# chalegg-glass

查了个蛋实现的 Web 液态玻璃组件库。导航栏支持 1–6 项、实时折射与色散、长按拖动、胶囊吸附和弹性回弹。库还包含圆形按钮、展开式导航与展示卡片。

## 运行演示

在项目目录运行 `npm run dev`，打开终端显示的地址。用鼠标滚轮或手指移动测试图，再长按底部任一标签，观察背景线条从栏身和选中胶囊下经过。

[完整效果演示](https://chalegg.online/chalegg-glass/) · [四种组件接入](docs/组件接入.md) · [折射与动效实现](docs/液态玻璃实现.md)

## 1.8.0 交互动效

打开 [触点与弹性示例](demo/gesture-optics.html)。点击波纹直接提亮原来的透射取样，保留场景色相，不叠加白色蒙层。圆形按钮、胶囊按钮、卡片、工具栏和浮层共用这层波纹；工具栏外壳不会放大，只有触点出光。导航选中胶囊在长按时独立提升背景亮度，不改变文字图标。

菜单和浮层从按下的位置计算拉伸，在面板内部移动也会有回弹。滑选只标记手势候选，未追加任何上次选项的状态；外部松手取消，键盘和短点仍可操作。长按拉动按钮会根据速度拉长、减速收紧、松手恢复。可独立关闭 `touchFeedback`、`draggable`、`tapRipple`、`velocityFeedback`；用 `dismissOnOutsideRelease: false` 保留 1.7 的外部松手行为。自定义滑杆或开关可复用 `createGestureFlex()` 的 `start`、`move`、`step`、`reset`。只在指针有效且未启用减少动态时应用其 `x/y` 伸缩。

沿用背景 Canvas 的 `dataset.revision` 和对齐取样方式。缺少 WebGL2 时保留磨砂与菜单操作；启用减少动态时关闭拖拽形变并缩短光波。


## 1.7.0 更新

组件共用全局材质设置。导航栏支持横向拖选、纵向轻拉与松手回弹。圆形菜单支持点击展开，也可以原地长按、滑入菜单项后松手选择。弹性拖拽和触点增亮可以分别启用。

环境边缘光现可独立用于照片或其他轮廓。在本地演示地址打开 `/demo/edge-light.html`，移动色带即可观察照片边框的颜色变化。示例中的特纳亚湖照片来自美国国家公园管理局（NPS）。[环境边缘光接入与交互分类](docs/环境边缘光.md)

## 接入导航栏

使用原生 ES modules 的页面可以直接引用 `src/navigation-bar.js` 和 `src/navigation-bar.css`。使用打包器的项目可下载 GitHub 的版本归档并安装。

```sh
curl -fL https://codeload.github.com/chalegg/chalegg-glass/tar.gz/refs/tags/v1.8.0 -o chalegg-glass-1.8.0.tgz
npm install ./chalegg-glass-1.8.0.tgz
```

```js
import { mountNavigationBar } from 'chalegg-glass';
import 'chalegg-glass/navigation-bar.css';

const unmount = mountNavigationBar(document.querySelector('[data-navigation-bar]'), {
  backdrop: document.querySelector('#wallpaper'),
});
```

双选项工具栏可加上 `data-nav-size="compact"`，直接使用 42 px 栏身、32 px 静态胶囊和 1.12 倍长按高度。展开导航可在容器上声明 `data-cg-backdrop="wallpaper"`，让栏身、胶囊和面板共同采样同一张背景图。

[紧凑预设与展开导航的完整接入示例](docs/组件接入.md#展开式导航栏)

## 署名与许可

推荐署名 **使用 chalegg-glass · 查了个蛋**，并链接到 [项目仓库](https://github.com/chalegg/chalegg-glass)。仓库中的 `NOTICE` 和 `CITATION.cff` 提供声明与引用格式。

本仓库的原创代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)。营利用途须另行取得书面授权。分发时请随附许可和 [NOTICE](NOTICE) 中的署名声明。
