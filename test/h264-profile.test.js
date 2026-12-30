const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/onvif-server');

function profiles(highQuality, lowQuality) {
    const config = { hostname: '192.0.2.10', highQuality, lowQuality };
    const media = createServer(config, console).onvif.MediaService.Media;
    return media.GetProfiles({}).Profiles.map(p => p.VideoEncoderConfiguration.H264.H264Profile);
}

test('existing configurations default to Main per stream', () => {
    assert.deepEqual(profiles({}), ['Main']);
    assert.deepEqual(profiles({}, {}), ['Main', 'Main']);
});

test('each supported profile is independent of the other stream', () => {
    for (const h264Profile of ['Baseline', 'Main', 'Extended', 'High']) {
        assert.deepEqual(profiles({ h264Profile }, {}), [h264Profile, 'Main']);
        assert.deepEqual(profiles({}, { h264Profile }), ['Main', h264Profile]);
    }
    assert.deepEqual(profiles({ h264Profile: 'High' }, { h264Profile: 'Baseline' }),
        ['High', 'Baseline']);
});

test('reject invalid explicit values at startup on either stream', () => {
    for (const h264Profile of [null, false, 1, '', 'main', 'Constrained Baseline', {}]) {
        assert.throws(() => profiles({ h264Profile }), /h264Profile/);
        assert.throws(() => profiles({}, { h264Profile }), /h264Profile/);
    }
});
