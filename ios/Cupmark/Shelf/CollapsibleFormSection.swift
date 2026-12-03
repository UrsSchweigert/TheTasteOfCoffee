import SwiftUI

/// A titled group of a form on the bag screens that starts closed (M2-T110): the confirm screen of the add flow, the
/// bag screen (adding and editing) and the description form. The header is one line (`CollapsibleSectionHeader`, the
/// title screen's header, a button with a chevron) and the rows come only once the group is open. The state is a
/// `@State` of the group: closed every time the screen is made, not stored, not synced (`SectionCollapse`).
///
/// - The header's identifier is `<identifier>-header`; its value says "Collapsed" or "Expanded" (VoiceOver and the UI
///   tests). The rows stay out of the view tree while the group is closed, so a UI test expands a group first
///   (by its header).
/// - `startsOpen` makes a group open when the screen is made (the characteristics of the description form, M2-T114).
/// - With `expansion` a screen can open the group itself (the summary row of the bag screen opens "My brews").
/// - Opening and closing take a short ease; with Reduce Motion they are instant.
struct CollapsibleFormSection<Content: View, Footer: View>: View {
    let title: LocalizedStringKey
    let identifier: String
    /// An art icon shown before the chevron, or nil.
    var icon: String?
    var expansion: Binding<SectionCollapse>?
    /// An explanation icon in the header plate (M2-T116).
    var info: InfoSpec?
    let content: Content
    let footer: Footer

    @State private var ownState: SectionCollapse
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(
        title: LocalizedStringKey,
        identifier: String,
        icon: String? = nil,
        expansion: Binding<SectionCollapse>? = nil,
        startsOpen: Bool = false,
        info: InfoSpec? = nil,
        @ViewBuilder content: () -> Content,
        @ViewBuilder footer: () -> Footer
    ) {
        _ownState = State(initialValue: SectionCollapse(isExpanded: startsOpen))
        self.title = title
        self.identifier = identifier
        self.icon = icon
        self.expansion = expansion
        self.info = info
        self.content = content()
        self.footer = footer()
    }

    private var state: Binding<SectionCollapse> {
        expansion ?? $ownState
    }

    var body: some View {
        // The header is a row of a section of its own, as on the title screen, so it shows with no rows below it.
        Section {
            CollapsibleSectionHeader(
                title: title,
                titleStyle: .title3,
                isExpanded: state.wrappedValue.isExpanded,
                icon: icon,
                info: info,
                identifier: "\(identifier)-header"
            ) {
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
                    state.wrappedValue.toggle()
                }
            }
            .marbleRow(horizontal: 0)
        }
        if state.wrappedValue.isExpanded {
            Section {
                content
            } footer: {
                footer
            }
            .surfaceRow()
        }
    }
}

extension CollapsibleFormSection where Footer == EmptyView {
    init(title: LocalizedStringKey, identifier: String, icon: String? = nil, expansion: Binding<SectionCollapse>? = nil, startsOpen: Bool = false, info: InfoSpec? = nil, @ViewBuilder content: () -> Content) {
        self.init(title: title, identifier: identifier, icon: icon, expansion: expansion, startsOpen: startsOpen, info: info, content: content, footer: { EmptyView() })
    }
}
