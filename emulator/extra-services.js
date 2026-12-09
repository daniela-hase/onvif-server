// onvif-server implements only a handful of ONVIF operations. Its WSDL
// imports the complete ONVIF WSDLs, so node-soap accepts every operation and
// crashes on the missing ones. This module adds the operations that clients
// commonly call after logging in, and turns the rest into ONVIF faults.

const os = require('os');

const onvifErrorNamespace = 'http://www.onvif.org/ver10/error';

function createFault(subcode, text) {
    return {
        Fault: {
            Code: { Value: 'soap:Receiver', Subcode: { Value: subcode } },
            Reason: { Text: text },
            statusCode: 500,
        },
    };
}

function findNetworkInterface(ipAddress) {
    for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
        const address = addresses.find((entry) => entry.family === 'IPv4' &&
            entry.address === ipAddress);
        if (address)
            return { name, address };
    }
    return null;
}

function createDeviceOperations(server, config) {
    const networkInterface = findNetworkInterface(server.getHostname());
    const interfaceName = networkInterface ? networkInterface.name : 'eth0';
    const prefixLength = networkInterface ?
        Number(networkInterface.address.cidr.split('/')[1]) : 24;

    return {
        GetScopes: () => ({
            Scopes: [
                'onvif://www.onvif.org/type/video_encoder',
                'onvif://www.onvif.org/Profile/Streaming',
                `onvif://www.onvif.org/hardware/${encodeURIComponent(server.getModel())}`,
                `onvif://www.onvif.org/name/${encodeURIComponent(config.name)}`,
                ...(config.macScope ? [`onvif://www.onvif.org/MacAddress/${config.mac}`] : []),
            ].map((scopeItem) => ({ ScopeDef: 'Fixed', ScopeItem: scopeItem })),
        }),

        GetEndpointReference: () => ({ GUID: `urn:uuid:${config.uuid}` }),

        GetHostname: () => ({
            HostnameInformation: { FromDHCP: false, Name: config.name },
        }),

        GetNetworkInterfaces: () => ({
            NetworkInterfaces: [{
                attributes: { token: interfaceName },
                Enabled: true,
                Info: { Name: interfaceName, HwAddress: config.mac, MTU: 1500 },
                IPv4: {
                    Enabled: true,
                    Config: {
                        Manual: [{ Address: server.getHostname(), PrefixLength: prefixLength }],
                        DHCP: false,
                    },
                },
            }],
        }),

        GetNetworkProtocols: () => ({
            NetworkProtocols: [
                { Name: 'HTTP', Enabled: true, Port: config.ports.server },
                { Name: 'RTSP', Enabled: true, Port: config.ports.rtsp },
            ],
        }),

        GetDNS: () => ({ DNSInformation: { FromDHCP: false } }),
        GetNTP: () => ({ NTPInformation: { FromDHCP: false } }),
        GetDiscoveryMode: () => ({ DiscoveryMode: 'Discoverable' }),

        GetUsers: () => ({
            User: config.username ?
                [{ Username: config.username, UserLevel: 'Administrator' }] : [],
        }),

        GetServiceCapabilities: () => ({
            Capabilities: {
                Network: {
                    attributes: {
                        IPFilter: false, ZeroConfiguration: false,
                        IPVersion6: false, DynDNS: false,
                    },
                },
                Security: {
                    attributes: { UsernameToken: Boolean(config.username), HttpDigest: false },
                },
                System: {
                    attributes: {
                        DiscoveryResolve: false, DiscoveryBye: false,
                        RemoteDiscovery: false, SystemBackup: false,
                        SystemLogging: false, FirmwareUpgrade: false,
                    },
                },
            },
        }),
    };
}

function createMediaOperations(server) {
    const findProfile = (token) => {
        const profile = server.profiles.find((entry) => entry.attributes.token === token);
        if (!profile)
            throw createFault('ter:InvalidArgVal', `No profile with token ${token}`);
        return profile;
    };
    const videoEncoderConfigurations = () =>
        server.profiles.map((profile) => profile.VideoEncoderConfiguration);
    const videoSourceConfigurations = () =>
        [server.profiles[0].VideoSourceConfiguration];
    const findConfiguration = (configurations, token) => {
        const configuration = configurations.find((entry) => entry.attributes.token === token);
        if (!configuration)
            throw createFault('ter:InvalidArgVal', `No configuration with token ${token}`);
        return configuration;
    };

    return {
        GetProfile: (args) => ({ Profile: findProfile(args.ProfileToken) }),

        GetVideoSourceConfigurations: () => ({ Configurations: videoSourceConfigurations() }),
        GetVideoSourceConfiguration: (args) => ({
            Configuration: findConfiguration(videoSourceConfigurations(), args.ConfigurationToken),
        }),

        GetVideoEncoderConfigurations: () => ({ Configurations: videoEncoderConfigurations() }),
        GetVideoEncoderConfiguration: (args) => ({
            Configuration: findConfiguration(videoEncoderConfigurations(), args.ConfigurationToken),
        }),

        GetAudioSources: () => ({ AudioSources: [] }),

        GetServiceCapabilities: () => ({
            Capabilities: {
                attributes: { SnapshotUri: true, Rotation: false },
                ProfileCapabilities: {
                    attributes: { MaximumNumberOfProfiles: server.profiles.length },
                },
                StreamingCapabilities: {
                    attributes: { RTPMulticast: false, RTP_TCP: true, RTP_RTSP_TCP: true },
                },
            },
        }),
    };
}

// node-soap passes null in place of the arguments of an empty request
// element, which onvif-server's operations dereference.
function wrapOperations(operations, soapService, serviceName, logger) {
    return new Proxy(operations, {
        get(target, operationName) {
            if (typeof operationName !== 'string')
                return target[operationName];
            const operation = target[operationName];
            if (typeof operation === 'function')
                return (args, ...rest) => operation(args || {}, ...rest);

            return () => {
                // node-soap collects the envelope namespaces from the WSDL,
                // which does not declare the ONVIF error namespace.
                if (!soapService.wsdl.xmlnsInEnvelope.includes('xmlns:ter='))
                    soapService.wsdl.xmlnsInEnvelope += ` xmlns:ter="${onvifErrorNamespace}"`;
                logger.warn(`Unsupported ${serviceName} operation ${operationName}`);
                throw createFault('ter:ActionNotSupported', `${operationName} is not supported`);
            };
        },
    });
}

function extendServer(server, config, logger) {
    const device = server.onvif.DeviceService;
    Object.assign(device.Device, createDeviceOperations(server, config));
    device.Device = wrapOperations(device.Device, server.deviceService, 'device', logger);

    const media = server.onvif.MediaService;
    Object.assign(media.Media, createMediaOperations(server));
    media.Media = wrapOperations(media.Media, server.mediaService, 'media', logger);
}

exports.extendServer = extendServer;
