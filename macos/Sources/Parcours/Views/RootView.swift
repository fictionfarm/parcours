import SwiftUI

struct RootView: View {
  @ObservedObject var model: AppModel

  var body: some View {
    ZStack {
      Color.clear
        .ignoresSafeArea()

      WebContainerView(model: model)
        .ignoresSafeArea(.container, edges: .top)

      switch model.serverState {
      case .idle, .starting:
        ProgressView("正在打开 Parcours…")
          .controlSize(.small)
      case .failed(let message):
        VStack(spacing: 14) {
          Image(systemName: "exclamationmark.triangle")
            .font(.system(size: 30, weight: .medium))
            .foregroundStyle(.orange)
          Text("无法启动本机服务")
            .font(.title2.weight(.semibold))
          Text(message)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 480)
          Button("重试") { model.retry() }
            .keyboardShortcut(.defaultAction)
        }
        .padding(32)
      case .ready:
        if let message = model.webContentError {
          VStack(spacing: 14) {
            Image(systemName: "rectangle.on.rectangle.slash")
              .font(.system(size: 30, weight: .medium))
              .foregroundStyle(.orange)
            Text("无法显示学习空间")
              .font(.title2.weight(.semibold))
            Text(message)
              .foregroundStyle(.secondary)
              .multilineTextAlignment(.center)
              .frame(maxWidth: 480)
            Button("重新载入") { model.reload() }
              .keyboardShortcut(.defaultAction)
          }
          .padding(32)
        } else if !model.webContentReady {
          ProgressView("正在装载学习空间…")
            .controlSize(.small)
        }
      }
    }
  }
}
