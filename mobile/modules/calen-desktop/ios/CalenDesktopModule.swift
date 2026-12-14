import ExpoModulesCore
import UIKit

// Desktop affordances for the calendar when the iPhone/iPad build runs on a
// Mac (or an iPad with a keyboard and pointer):
//  - keyboard shortcuts: UIKeyCommands on the window's root view controller,
//    each reported to JS as an `onKey` event carrying the command's name;
//  - right-click menus: CalenContextMenuView, a container whose
//    UIContextMenuInteraction shows the items it is given (right-click on a
//    Mac, touch-and-hold on an iPad) and reports the picked item's id.

let calenKeyNotification = Notification.Name("CalenDesktopKeyCommand")

extension UIViewController {
  @objc func calenDesktopKeyCommand(_ sender: UIKeyCommand) {
    guard let name = sender.propertyList as? String else { return }
    NotificationCenter.default.post(name: calenKeyNotification, object: nil, userInfo: ["key": name])
  }
}

private struct KeySpec {
  let name: String
  let title: String
  let input: String
  let flags: UIKeyModifierFlags
}

private let keySpecs: [KeySpec] = [
  KeySpec(name: "new", title: "New Event", input: "n", flags: .command),
  KeySpec(name: "today", title: "Go to Today", input: "t", flags: .command),
  KeySpec(name: "day", title: "Day", input: "1", flags: .command),
  KeySpec(name: "week", title: "Week", input: "2", flags: .command),
  KeySpec(name: "month", title: "Month", input: "3", flags: .command),
  KeySpec(name: "year", title: "Year", input: "4", flags: .command),
  KeySpec(name: "prev", title: "Previous", input: UIKeyCommand.inputLeftArrow, flags: .command),
  KeySpec(name: "next", title: "Next", input: UIKeyCommand.inputRightArrow, flags: .command),
  KeySpec(name: "prev", title: "Previous", input: UIKeyCommand.inputLeftArrow, flags: []),
  KeySpec(name: "next", title: "Next", input: UIKeyCommand.inputRightArrow, flags: []),
  KeySpec(name: "search", title: "Find", input: "f", flags: .command),
  KeySpec(name: "edit", title: "Edit Event", input: "e", flags: .command),
  KeySpec(name: "delete", title: "Delete Event", input: "\u{8}", flags: []),
  KeySpec(name: "delete", title: "Delete Event", input: "\u{8}", flags: .command),
  KeySpec(name: "close", title: "Close", input: UIKeyCommand.inputEscape, flags: []),
  KeySpec(name: "sidebar", title: "Show Sidebar", input: "s", flags: [.command, .control]),
]

public class CalenDesktopModule: Module {
  private var observer: NSObjectProtocol?
  private var installed: [(UIViewController, UIKeyCommand)] = []

  public func definition() -> ModuleDefinition {
    Name("CalenDesktop")

    Events("onKey")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: calenKeyNotification, object: nil, queue: .main
      ) { [weak self] note in
        guard let key = note.userInfo?["key"] as? String else { return }
        self?.sendEvent("onKey", ["key": key])
      }
      DispatchQueue.main.async { self.installKeyCommands() }
    }

    OnStopObserving {
      if let observer = self.observer {
        NotificationCenter.default.removeObserver(observer)
        self.observer = nil
      }
      DispatchQueue.main.async { self.removeKeyCommands() }
    }

    View(CalenContextMenuView.self) {
      Events("onSelect")
      Prop("items") { (view: CalenContextMenuView, items: [[String: Any]]) in
        view.items = items
      }
    }
  }

  private func rootViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap { $0.windows }
    let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first
    return window?.rootViewController
  }

  private func installKeyCommands() {
    guard installed.isEmpty, let root = rootViewController() else { return }
    for spec in keySpecs {
      let command = UIKeyCommand(
        title: spec.title,
        action: #selector(UIViewController.calenDesktopKeyCommand(_:)),
        input: spec.input,
        modifierFlags: spec.flags,
        propertyList: spec.name
      )
      root.addKeyCommand(command)
      installed.append((root, command))
    }
  }

  private func removeKeyCommands() {
    for (vc, command) in installed { vc.removeKeyCommand(command) }
    installed.removeAll()
  }
}

class CalenContextMenuView: ExpoView, UIContextMenuInteractionDelegate {
  let onSelect = EventDispatcher()
  var items: [[String: Any]] = []

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addInteraction(UIContextMenuInteraction(delegate: self))
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    if items.isEmpty { return nil }
    let snapshot = items
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      let actions: [UIMenuElement] = snapshot.map { item in
        let id = item["id"] as? String ?? ""
        let title = item["title"] as? String ?? ""
        let image = (item["systemImage"] as? String).flatMap { UIImage(systemName: $0) }
        let destructive = item["destructive"] as? Bool ?? false
        return UIAction(title: title, image: image, attributes: destructive ? .destructive : []) { _ in
          self?.onSelect(["id": id])
        }
      }
      return UIMenu(title: "", children: actions)
    }
  }
}
