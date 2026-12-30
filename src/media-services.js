const schema = 'http://www.onvif.org/ver10/schema';

// The response and its immediate children belong to the media service.
// Fields within the four supported schema payloads belong to ONVIF types.
function fields(value) {
    if (Array.isArray(value)) return value.map(fields);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) =>
        key === 'attributes' ? [key, child] : ['tt:' + key, fields(child)]));
}

// Adapt only the wire representation. Keep the original handler results
// usable by callers and avoid modifying shared profiles across requests.
module.exports = function mediaServices(services) {
    const media = { ...services.MediaService.Media };
    for (const method of ['GetProfiles', 'GetVideoSources', 'GetStreamUri', 'GetSnapshotUri']) {
        const handler = media[method];
        media[method] = args => {
            const result = handler(args);
            const response = { attributes: { 'xmlns:tt': schema } };
            for (const [key, value] of Object.entries(result)) response[key] = fields(value);
            return response;
        };
    }
    return { ...services, MediaService: { ...services.MediaService, Media: media } };
};
