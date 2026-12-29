export class MapAnythingClient {
    constructor(endpoint, fetcher = fetch) {
        this.endpoint = endpoint;
        this.fetcher = fetcher;
        if (!/^https?:\/\//.test(endpoint))
            throw new Error('endpoint must be an absolute HTTP(S) URL');
    }
    async reconstruct(input, signal) {
        if (!input.images.length)
            throw new Error('at least one image is required');
        const response = await this.fetcher(`${this.endpoint.replace(/\/$/, '')}/reconstruct`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(input),
            signal,
        });
        if (!response.ok)
            throw new Error(`MapAnything service returned ${response.status}: ${await response.text()}`);
        const data = await response.json();
        if (!Array.isArray(data.points) || !Array.isArray(data.cameraPoses))
            throw new Error('invalid reconstruction response');
        return data;
    }
}
