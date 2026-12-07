#import <Foundation/Foundation.h>
#import <Capacitor/Capacitor.h>

CAP_PLUGIN(NativeMidiPlugin, "NativeMidiPlugin",
    CAP_PLUGIN_METHOD(listDevices, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendRaw, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendCommand, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(sendMidi, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(openBluetoothMidiDialog, CAPPluginReturnPromise);
)
