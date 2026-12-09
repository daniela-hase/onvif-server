#!/usr/bin/env node
// Runs in place of main.js: serves virtual cameras with streams from a local
// RTSP server rather than proxying real ones, and lets the SOAP services
// require WS-Security UsernameToken credentials, which onvif-server lacks.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const simpleLogger = require('simple-node-logger-se');
const yaml = require('yaml');

const onvifServer = require('../src/onvif-server');
const { extendServer } = require('./extra-services');

const onvifServerDir = path.join(__dirname, '..');

// ONVIF Core: these must be answered without credentials, since clients call
// them before (or in order to) authenticate.
const preAuthMethods = new Set([
    'GetWsdlUrl',
    'GetServices',
    'GetServiceCapabilities',
    'GetCapabilities',
    'GetHostname',
    'GetSystemDateAndTime',
    'GetEndpointReference',
]);

const passwordDigestType = 'http://docs.oasis-open.org/wss/2004/01/' +
    'oasis-200401-wss-username-token-profile-1.0#PasswordDigest';

// node-soap yields either a string or { attributes, $value } per element.
function textOf(element) {
    if (element === undefined || element === null)
        return '';
    if (typeof element === 'object')
        return element.$value === undefined ? '' : String(element.$value);
    return String(element);
}

function isAuthorized(security, credentials) {
    const token = security && security.UsernameToken;
    if (!token)
        return false;
    if (textOf(token.Username) !== credentials.username)
        return false;

    const password = textOf(token.Password);
    const passwordType = token.Password && token.Password.attributes &&
        token.Password.attributes.Type;
    if (passwordType !== passwordDigestType)
        return password === credentials.password;

    const nonce = Buffer.from(textOf(token.Nonce), 'base64');
    const expectedDigest = crypto.createHash('sha1')
        .update(Buffer.concat([nonce, Buffer.from(textOf(token.Created) + credentials.password)]))
        .digest('base64');
    return password === expectedDigest;
}

function createAuthenticator(credentials, logger) {
    return (security, callback, request, envelope) => {
        const methodName = Object.keys((envelope && envelope.Body) || {})[0];
        if (preAuthMethods.has(methodName))
            return true;
        const isAllowed = isAuthorized(security, credentials);
        if (!isAllowed)
            logger.warn(`Rejected ${methodName} from ${request.socket.remoteAddress}`);
        return isAllowed;
    };
}

const args = process.argv.slice(2);
const isDebugEnabled = args.includes('--debug');
const hasMacScope = args.includes('--mac-scope');
const hasDistinctMacs = args.includes('--distinct-macs');
const hasDuplicateUuid = args.includes('--duplicate-uuid');

// A locally administered address of its own for each device, as cameras
// behind one NAT or port forward have
function distinctMac(mac, index) {
    const octets = mac.split(':').map((octet) => parseInt(octet, 16));
    octets[0] |= 0x02;
    octets[5] = index + 1;
    return octets.map((octet) => octet.toString(16).padStart(2, '0')).join(':');
}
const configPath = path.resolve(args.find((arg) => !arg.startsWith('-')) ||
    path.join(__dirname, 'cameras.yaml'));

const logger = simpleLogger.createSimpleLogger();
if (isDebugEnabled)
    logger.setLevel('trace');

const config = yaml.parse(fs.readFileSync(configPath, 'utf8'));

// onvif-server loads its WSDL files and snapshot.png relative to the cwd.
process.chdir(onvifServerDir);

for (const [index, deviceConfig] of config.onvif.entries()) {
    if (hasMacScope)
        deviceConfig.macScope = true;
    // As firmware with a hardcoded UUID does
    if (hasDuplicateUuid)
        deviceConfig.uuid = config.onvif[0].uuid;
    const server = onvifServer.createServer(deviceConfig, logger);
    if (!server.getHostname()) {
        logger.error(`No IPv4 address found for MAC address ${deviceConfig.mac}`);
        process.exit(1);
    }
    // onvif-server only looks up its interface by MAC address on creation
    if (hasDistinctMacs)
        deviceConfig.mac = distinctMac(deviceConfig.mac, index);

    server.startServer();
    extendServer(server, deviceConfig, logger);
    server.startDiscovery();
    if (isDebugEnabled)
        server.enableDebugOutput();

    if (deviceConfig.username) {
        const authenticator = createAuthenticator(deviceConfig, logger);
        server.deviceService.authenticate = authenticator;
        server.mediaService.authenticate = authenticator;
    }

    logger.info(`${deviceConfig.name} listening on ` +
        `http://${server.getHostname()}:${deviceConfig.ports.server}/onvif/device_service` +
        (deviceConfig.username ? ` (user ${deviceConfig.username})` : ' (no authentication)'));
}
