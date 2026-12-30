const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const soap = require('soap');
const { parseStringPromise } = require('xml2js');
const { createServer } = require('../src/onvif-server');
const mediaServices = require('../src/media-services');

const media = 'http://www.onvif.org/ver10/media/wsdl';
const types = 'http://www.onvif.org/ver10/schema';
const envelope = 'http://www.w3.org/2003/05/soap-envelope';

// Small document/literal binding so no schema downloads are needed.
function binding(method) {
    return `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"
        xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
        xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:m="${media}" targetNamespace="${media}">
        <types><xs:schema targetNamespace="${media}" elementFormDefault="qualified">
          <xs:element name="${method}" type="xs:anyType"/>
          <xs:element name="${method}Response" type="xs:anyType"/>
        </xs:schema></types>
        <message name="Input"><part name="parameters" element="m:${method}"/></message>
        <message name="Output"><part name="parameters" element="m:${method}Response"/></message>
        <portType name="Port"><operation name="${method}">
          <input message="m:Input"/><output message="m:Output"/>
        </operation></portType>
        <binding name="Binding" type="m:Port">
          <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
          <operation name="${method}"><soap:operation soapAction="${media}/${method}"/>
            <input><soap:body use="literal"/></input><output><soap:body use="literal"/></output>
          </operation>
        </binding>
        <service name="MediaService"><port name="Media" binding="m:Binding">
          <soap:address location="http://localhost/media"/>
        </port></service>
    </definitions>`;
}

function children(node, uri, local) {
    const matches = node.$$.filter(child => child.$ns.local === local);
    assert.ok(matches.length > 0, local);
    for (const match of matches) assert.equal(match.$ns.uri, uri, local);
    return matches;
}

for (const [method, name] of Object.entries({
    GetProfiles: 'Profiles', GetVideoSources: 'VideoSources',
    GetStreamUri: 'MediaUri', GetSnapshotUri: 'MediaUri'
})) {
    test(method + ' preserves service wrappers and qualifies typed fields', async t => {
        const highQuality = { width: 640, height: 480, framerate: 25, quality: 4,
            bitrate: 1024, rtsp: '/video?a=1&b=2' };
        const camera = createServer({ hostname: '192.0.2.10', ports: { rtsp: 8554, server: 8080 },
            highQuality, lowQuality: { ...highQuality } }, console);
        const server = http.createServer();
        t.after(() => server.close());
        await new Promise((resolve, reject) => soap.listen(server, {
            path: '/media', services: mediaServices(camera.onvif), xml: binding(method),
            forceSoap12Headers: true, callback: err => err ? reject(err) : resolve()
        }));
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const input = method.endsWith('Uri') ? '<q:ProfileToken>main_stream</q:ProfileToken>' : '';
        const result = await fetch('http://127.0.0.1:' + server.address().port + '/media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/soap+xml', Connection: 'close' },
            body: `<s:Envelope xmlns:s="${envelope}" xmlns:q="${media}"><s:Body>
                <q:${method}>${input}</q:${method}></s:Body></s:Envelope>`
        });
        assert.equal(result.status, 200);
        const doc = await parseStringPromise(await result.text(), {
            xmlns: true, explicitChildren: true, preserveChildrenOrder: true
        });
        const root = Object.values(doc)[0];
        assert.deepEqual(root.$ns, { uri: envelope, local: 'Envelope' });
        const [body] = children(root, envelope, 'Body');
        const [response] = children(body, media, method + 'Response');
        const payloads = children(response, media, name);
        function checkFields(node) {
            for (const child of node.$$ || []) {
                assert.equal(child.$ns.uri, types, child.$ns.local);
                checkFields(child);
            }
        }
        payloads.forEach(checkFields);
        if (method === 'GetProfiles') {
            assert.equal(payloads.length, 2);
            assert.equal(payloads[0].$.token.uri, '');
            assert.equal(payloads[0].$.token.value, 'main_stream');
            const [encoder] = children(payloads[0], types, 'VideoEncoderConfiguration');
            const [h264] = children(encoder, types, 'H264');
            assert.equal(children(h264, types, 'H264Profile')[0]._, 'Main');
            assert.equal(camera.profiles[0].Name, 'MainStream');
        } else if (method === 'GetVideoSources') {
            children(payloads[0], types, 'Resolution');
        } else {
            const [uri] = children(payloads[0], types, 'Uri');
            assert.equal(uri._, method === 'GetStreamUri'
                ? 'rtsp://192.0.2.10:8554/video?a=1&b=2' : 'http://192.0.2.10:8080/snapshot.png');
        }
    });
}
