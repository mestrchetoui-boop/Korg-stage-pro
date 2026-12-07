import Foundation
import CoreMIDI
import CoreBluetooth
import WebKit
import Capacitor
#if canImport(CoreAudioKit)
import CoreAudioKit
#endif

/**
 * NativeMidiPlugin
 * Native CoreMIDI & BLE MIDI Bridge for iOS (.ipa).
 * Supports automatic discovery of USB-C / Lightning MIDI cables,
 * official CABTMIDICentralViewController BLE MIDI pairing,
 * and sendRaw(bytes) dispatching across all 16 MIDI channels.
 */
@objc(NativeMidiPlugin)
public class NativeMidiPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    public let identifier = "NativeMidiPlugin"
    public let jsName = "NativeMidiPlugin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "listDevices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendRaw", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendCommand", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendMidi", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openBluetoothMidiDialog", returnType: CAPPluginReturnPromise)
    ]

    private var midiClient: MIDIClientRef = 0
    private var inputPort: MIDIPortRef = 0
    private var outputPort: MIDIPortRef = 0
    private var isMidiSetup = false
    private weak var observedWebView: WKWebView?

    override public func load() {
        super.load()
        setupCoreMidi()
        attachScriptMessageHandler()
    }

    private func attachScriptMessageHandler() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let webView = self.bridge?.webView else { return }
            self.observedWebView = webView

            let ucc = webView.configuration.userContentController
            ucc.removeScriptMessageHandler(forName: "nativeMidi")
            ucc.add(self, name: "nativeMidi")
            ucc.removeScriptMessageHandler(forName: "coreMidi")
            ucc.add(self, name: "coreMidi")
        }
    }

    private func setupCoreMidi() {
        guard !isMidiSetup else { return }

        var status = MIDIClientCreateWithBlock("MaqamStageProMidiClient" as CFString, &midiClient) { [weak self] notifyRef in
            self?.handleMidiNotification(notifyRef)
        }

        guard status == noErr else {
            print("[NativeMIDI] Failed to create MIDIClient: \(status)")
            return
        }

        status = MIDIOutputPortCreate(midiClient, "MaqamStageProOut" as CFString, &outputPort)
        if status != noErr {
            print("[NativeMIDI] Failed to create OutputPort: \(status)")
        }

        status = MIDIInputPortCreateWithBlock(midiClient, "MaqamStageProIn" as CFString, &inputPort) { [weak self] pktList, _ in
            self?.handleIncomingPacketList(pktList)
        }

        if status != noErr {
            print("[NativeMIDI] Failed to create InputPort: \(status)")
        } else {
            connectAllSources()
        }

        isMidiSetup = true
    }

    private func connectAllSources() {
        guard inputPort != 0 else { return }
        let sourceCount = MIDIGetNumberOfSources()
        for i in 0..<sourceCount {
            let src = MIDIGetSource(i)
            MIDIPortConnectSource(inputPort, src, nil)
        }
        notifyDeviceList()
    }

    private func handleMidiNotification(_ notifyRef: UnsafePointer<MIDINotification>) {
        let msgId = notifyRef.pointee.messageID
        switch msgId {
        case .msgSetupChanged, .msgObjectAdded, .msgObjectRemoved:
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.connectAllSources()
            }
        default:
            break
        }
    }

    private func handleIncomingPacketList(_ pktList: UnsafePointer<MIDIPacketList>) {
        let packetList = pktList.pointee
        var packet = packetList.packet

        for _ in 0..<packetList.numPackets {
            var bytes = [UInt8]()
            let len = Int(packet.length)
            if len > 0 {
                withUnsafePointer(to: &packet.data) { ptr in
                    let rawPtr = UnsafeRawPointer(ptr).assumingMemoryBound(to: UInt8.self)
                    for k in 0..<len {
                        bytes.append(rawPtr[k])
                    }
                }
            }

            if !bytes.isEmpty {
                dispatchBytesToJavaScript(bytes)
            }

            packet = MIDIPacketNext(&packet).pointee
        }
    }

    private func dispatchBytesToJavaScript(_ bytes: [UInt8]) {
        let jsonArray = "[" + bytes.map { String($0) }.joined(separator: ",") + "]"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }

            self.notifyListeners("midiReceive", data: [
                "bytes": bytes.map { Int($0) },
                "command": bytes.map { Int($0) }
            ])
            self.notifyListeners("commandReceive", data: [
                "command": bytes.map { Int($0) },
                "bytes": bytes.map { Int($0) }
            ])

            guard let webView = self.bridge?.webView ?? self.observedWebView else { return }
            let js = """
            (function() {
                var b = \(jsonArray);
                if (typeof window.__onNativeMidiIn === 'function') {
                    window.__onNativeMidiIn(b);
                }
                if (typeof window.__onCoreMidiIn === 'function') {
                    window.__onCoreMidiIn(b);
                }
                window.dispatchEvent(new CustomEvent('nativemidi-in', { detail: b }));
                window.dispatchEvent(new CustomEvent('coremidi-in', { detail: b }));
            })();
            """
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func getConnectedDeviceNames() -> [String] {
        var names: [String] = []
        let srcCount = MIDIGetNumberOfSources()
        for i in 0..<srcCount {
            let endpoint = MIDIGetSource(i)
            if let name = getEndpointName(endpoint) {
                names.append(name)
            }
        }
        let dstCount = MIDIGetNumberOfDestinations()
        for i in 0..<dstCount {
            let endpoint = MIDIGetDestination(i)
            if let name = getEndpointName(endpoint) {
                if !names.contains(name) {
                    names.append(name)
                }
            }
        }
        return names
    }

    private func getEndpointName(_ endpoint: MIDIEndpointRef) -> String? {
        var unmanagedName: Unmanaged<CFString>?
        let status = MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &unmanagedName)
        if status == noErr, let cfStr = unmanagedName?.takeRetainedValue() {
            return cfStr as String
        }
        var unmanagedFallback: Unmanaged<CFString>?
        let status2 = MIDIObjectGetStringProperty(endpoint, kMIDIPropertyName, &unmanagedFallback)
        if status2 == noErr, let cfStr2 = unmanagedFallback?.takeRetainedValue() {
            return cfStr2 as String
        }
        return nil
    }

    private func notifyDeviceList() {
        let devs = getConnectedDeviceNames()
        notifyListeners("deviceChange", data: ["devices": devs])
    }

    public func sendMidiBytes(_ bytes: [UInt8]) {
        guard !bytes.isEmpty, outputPort != 0 else { return }
        let destCount = MIDIGetNumberOfDestinations()
        guard destCount > 0 else { return }

        let packetBufferSize = 1024 + bytes.count * 2
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: packetBufferSize)
        defer { buffer.deallocate() }

        let packetList = buffer.withMemoryRebound(to: MIDIPacketList.self, capacity: 1) { $0 }
        var curPacket = MIDIPacketListInit(packetList)
        curPacket = MIDIPacketListAdd(packetList, packetBufferSize, curPacket, 0, bytes.count, bytes)

        for i in 0..<destCount {
            let dest = MIDIGetDestination(i)
            MIDISend(outputPort, dest, packetList)
        }
    }

    // MARK: - Capacitor Plugin Methods

    @objc public func listDevices(_ call: CAPPluginCall) {
        let devs = getConnectedDeviceNames()
        call.resolve(["devices": devs])
    }

    @objc public func sendRaw(_ call: CAPPluginCall) {
        if let raw = call.getArray("bytes", Int.self) ?? call.getArray("data", Int.self) ?? call.getArray("command", Int.self) {
            let bytes = raw.map { UInt8($0 & 0xFF) }
            sendMidiBytes(bytes)
            call.resolve(["status": "sent", "count": bytes.count])
            return
        }
        call.reject("Missing bytes, data or command array")
    }

    @objc public func sendCommand(_ call: CAPPluginCall) {
        sendRaw(call)
    }

    @objc public func sendMidi(_ call: CAPPluginCall) {
        sendRaw(call)
    }

    @objc public func openBluetoothMidiDialog(_ call: CAPPluginCall) {
        #if canImport(CoreAudioKit)
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.reject("Plugin deallocated")
                return
            }
            guard let rootVc = self.bridge?.viewController else {
                call.reject("Unable to locate root viewController")
                return
            }

            let btVc = CABTMIDICentralViewController()
            let nav = UINavigationController(rootViewController: btVc)
            let doneBtn = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(self.dismissBtDialog(_:)))
            btVc.navigationItem.rightBarButtonItem = doneBtn
            btVc.title = "Bluetooth MIDI"

            rootVc.present(nav, animated: true) {
                call.resolve(["status": "opened"])
            }
        }
        #else
        call.reject("CoreAudioKit not supported on this platform")
        #endif
    }

    #if canImport(CoreAudioKit)
    @objc private func dismissBtDialog(_ sender: Any) {
        bridge?.viewController?.dismiss(animated: true) { [weak self] in
            self?.connectAllSources()
        }
    }
    #endif

    // MARK: - WKScriptMessageHandler (Fast Path WebKit Message Handler)

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nativeMidi" || message.name == "coreMidi" else { return }

        if let dict = message.body as? [String: Any] {
            if let arr = (dict["bytes"] as? [Int]) ?? (dict["command"] as? [Int]) ?? (dict["data"] as? [Int]) {
                sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
                return
            }
        } else if let arr = message.body as? [Int] {
            sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
        }
    }
}
