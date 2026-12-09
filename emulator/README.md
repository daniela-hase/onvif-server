# ONVIF camera emulator

Three virtual ONVIF Profile S cameras on one host, for testing ONVIF clients
without real cameras. The virtual devices answer WS-Discovery and the device
and media services, and [MediaMTX](https://github.com/bluenviron/mediamtx)
serves their RTSP streams, looping local video files with ffmpeg.

The devices share one host, one MAC address and one RTSP server, as cameras
behind one encoder, NVR or gateway do. Options turn them into other variants
that clients must cope with (see below).

`emulator.js` runs in place of `main.js` and leaves onvif-server's own code
alone. It adds WS-Security authentication and the operations that clients
commonly call after logging in (`extra-services.js`), and it starts no TCP
proxy, as MediaMTX serves the streams on this host.

## Usage

Needs Node.js, ffmpeg and curl.

```sh
./setup.sh                          # npm install, and fetch a pinned MediaMTX
./prepare-media.sh <video file> 60  # transcode 60 s of any video into media/
./run.sh                            # add --debug to log SOAP requests
```

`run.sh` runs `npm run emulator` beside MediaMTX, and kills both (and the
ffmpeg processes that MediaMTX starts) when it stops. `npm run emulator --
[options] [config]` runs the devices alone.

Before the first run, set `mac` on every device in `cameras.yaml` to the MAC
address of the interface that the devices should bind to and advertise.

| Option | Effect |
|---|---|
| `--debug` | Log every SOAP request. |
| `--mac-scope` | Advertise `onvif://www.onvif.org/MacAddress/<address>` in WS-Discovery and GetScopes (ONVIF Core, Table 8), as many cameras do. Clients may identify devices by it before connecting. `macScope: true` does so for one device. |
| `--distinct-macs` | Report a locally administered MAC address of its own for each device (the configured one with bit 0x02 set in the first octet and the device's number as the last octet), as cameras behind NAT or a port forward do. The devices still bind to the configured interface. This tells problems with devices on one host apart from problems with devices that share a MAC address. |
| `--duplicate-uuid` | Give every device the first device's UUID, and so the same WS-Discovery endpoint reference, as firmware with a hardcoded UUID does. |
| `--drop-after SECONDS` | Kill the servers that long after each start, and start them again `--down-for` seconds (20 by default) later, in a loop. The cameras vanish without a WS-Discovery Bye and RTSP connections break, as with a pulled cable. |

## Cameras

| Device service | Name | Manufacturer, model | Streams |
|---|---|---|---|
| `http://<ip>:8081/onvif/device_service` | Lobby | Acme, Emulator One | `/main`, `/sub` |
| `http://<ip>:8083/onvif/device_service` | Emulator Two | Acme, Emulator Two | `/main`, `/sub` |
| `http://<ip>:8085/onvif/device_service` | Emulator Three | Acme, Emulator Three | `/negative-main`, `/negative-sub` |

The second and third devices are named after their models, as cameras that
nobody named are. The media service of each device is on the same port at
`/onvif/media_service`. Clients that ask for an "ONVIF port" need 8081, 8083
or 8085; given the RTSP port 8554 instead, they reach MediaMTX, which closes
the connection with "invalid HTTP request".

The first two devices stream the same media, while the third streams the
footage in negative, so a client that confuses it with the others shows the
wrong picture. Each clip also has its camera and format burnt into the top
left corner. `GetStreamUri` returns:

| URL | Device | Stream |
|---|---|---|
| `rtsp://<ip>:8554/main` | first two | H.264 1920x1080 @ 30 |
| `rtsp://<ip>:8554/sub` | first two | H.264 640x360 @ 30 |
| `rtsp://<ip>:8554/negative-main` | third | H.264 1920x1080 @ 30, negative |
| `rtsp://<ip>:8554/negative-sub` | third | H.264 640x360 @ 30, negative |

## Credentials

Both the SOAP services and RTSP require the username `admin` and the password
`airserver`. They are set in both `cameras.yaml` and `mediamtx.yml`.

- SOAP accepts WS-Security UsernameToken with either PasswordDigest or
  PasswordText. The ONVIF pre-auth methods (GetSystemDateAndTime,
  GetCapabilities, GetServices, GetEndpointReference and a few more) need no
  credentials.
- RTSP accepts Basic and Digest authentication. ffmpeg on localhost may
  publish without credentials.
- Removing `username` from `cameras.yaml` turns off SOAP authentication.

Authentication is less strict than on a real camera. HTTP Digest
authentication is not supported, the `Created` timestamp and nonce replays go
unchecked, and a rejected request gets HTTP 401 with the fault subcode
`AuthenticationFailure` rather than `ter:NotAuthorized`.

## Gotchas

- A firewall blocks the emulator from other hosts. Open 3702/udp
  (discovery), 8081/tcp, 8083/tcp and 8085/tcp (SOAP), 8554/tcp (RTSP) and
  8000-8001/udp (RTP and RTCP).
- Other WS-Discovery daemons (e.g. Samba's `wsdd`) may also listen on
  3702/udp. Both receive the multicast probes, so they coexist.
- ProbeMatches are sent from an ephemeral port rather than from 3702.
- The WSDL files import the complete ONVIF WSDLs from onvif.org, so startup
  needs internet access. Until the download finishes (about two seconds), the
  SOAP endpoints answer 404.
- onvif-server implements only a few operations, and `extra-services.js`
  adds some more. Any other operation gets a `ter:ActionNotSupported` fault,
  and the emulator logs a warning naming it.
- node-soap puts response child elements in the service namespace (e.g.
  `tds:ScopeDef` or `trt:Width`) rather than in `tt:`. Lenient clients accept
  this, while schema-validating clients may reject the responses.
