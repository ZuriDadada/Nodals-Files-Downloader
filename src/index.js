// Nodals Download
// GitHub Download Proxy - Version 0.1

const MAX_FILE_SIZE = 100 * 1024 * 1024;
const MAX_REDIRECTS = 5;

// Only these GitHub-related hosts are permitted.
const ALLOWED_HOSTS = new Set([
    "github.com",
    "www.github.com",
    "raw.githubusercontent.com",
    "codeload.github.com",
    "gist.githubusercontent.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com"
]);

// Check whether a URL is permitted.
function isAllowedURL(url) {
    return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        ALLOWED_HOSTS.has(url.hostname.toLowerCase())
    );
}

// Add CORS headers to a response.
function addCorsHeaders(headers) {
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set(
        "Access-Control-Allow-Methods",
        "GET, HEAD, OPTIONS"
    );
    headers.set(
        "Access-Control-Allow-Headers",
        "Accept, Range"
    );
    headers.set(
        "Access-Control-Expose-Headers",
        "Content-Length, Content-Type, Content-Disposition, Content-Range, Accept-Ranges"
    );

    return headers;
}

// Return a JSON error response.
function errorResponse(message, status) {
    const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8"
    });

    addCorsHeaders(headers);

    return new Response(
        JSON.stringify({
            error: message
        }),
        {
            status,
            headers
        }
    );
}

// Handle incoming requests.
export default {
    async fetch(request) {
        const method = request.method;

        // Handle CORS preflight requests.
        if (method === "OPTIONS") {
            const headers = new Headers();

            addCorsHeaders(headers);

            return new Response(null, {
                status: 204,
                headers
            });
        }

        // Only allow GET and HEAD.
        if (method !== "GET" && method !== "HEAD") {
            return errorResponse(
                "Method not allowed",
                405
            );
        }

        // Read the target URL from the query parameter.
        const requestURL = new URL(request.url);
        const target = requestURL.searchParams.get("url");

        if (!target) {
            return errorResponse(
                "Missing URL parameter",
                400
            );
        }

        let currentURL;

        try {
            currentURL = new URL(target);
        } catch {
            return errorResponse(
                "Invalid URL",
                400
            );
        }

        if (!isAllowedURL(currentURL)) {
            return errorResponse(
                "URL host is not allowed",
                403
            );
        }

        // Forward only the necessary request headers.
        const headers = new Headers();

        if (request.headers.has("Accept")) {
            headers.set(
                "Accept",
                request.headers.get("Accept")
            );
        }

        if (request.headers.has("Range")) {
            headers.set(
                "Range",
                request.headers.get("Range")
            );
        }

        let upstreamResponse;

        try {
            // Follow redirects manually so every destination
            // can be checked before making another request.
            for (
                let redirectCount = 0;
                redirectCount <= MAX_REDIRECTS;
                redirectCount++
            ) {
                upstreamResponse = await fetch(currentURL.href, {
                    method,
                    headers,
                    redirect: "manual"
                });

                const status = upstreamResponse.status;

                const isRedirect = [
                    301,
                    302,
                    303,
                    307,
                    308
                ].includes(status);

                if (!isRedirect) {
                    break;
                }

                const location =
                    upstreamResponse.headers.get("Location");

                if (!location) {
                    return errorResponse(
                        "Redirect location is missing",
                        502
                    );
                }

                if (redirectCount === MAX_REDIRECTS) {
                    return errorResponse(
                        "Too many redirects",
                        502
                    );
                }

                try {
                    currentURL = new URL(
                        location,
                        currentURL
                    );
                } catch {
                    return errorResponse(
                        "Invalid redirect URL",
                        502
                    );
                }

                if (!isAllowedURL(currentURL)) {
                    return errorResponse(
                        "Redirect host is not allowed",
                        403
                    );
                }
            }

        } catch (error) {
            return errorResponse(
                "Failed to fetch GitHub resource",
                502
            );
        }

        // Check the file size if Content-Length is available.
        const contentLength = Number(
            upstreamResponse.headers.get("Content-Length")
        );

        if (
            Number.isFinite(contentLength) &&
            contentLength > MAX_FILE_SIZE
        ) {
            return errorResponse(
                "File exceeds the 100 MiB limit",
                413
            );
        }

        // Copy the upstream response headers.
        const responseHeaders = new Headers(
            upstreamResponse.headers
        );

        addCorsHeaders(responseHeaders);

        responseHeaders.set(
            "X-Content-Type-Options",
            "nosniff"
        );

        // Stream the response while enforcing the size limit.
        let responseBody = upstreamResponse.body;

        if (responseBody && method !== "HEAD") {
            let receivedSize = 0;

            responseBody = responseBody.pipeThrough(
                new TransformStream({
                    transform(chunk, controller) {
                        receivedSize += chunk.byteLength;

                        if (receivedSize > MAX_FILE_SIZE) {
                            controller.error(
                                new Error("File exceeds the 100 MiB limit")
                            );
                            return;
                        }

                        controller.enqueue(chunk);
                    }
                })
            );
        }

        return new Response(responseBody, {
            status: upstreamResponse.status,
            statusText: upstreamResponse.statusText,
            headers: responseHeaders
        });
    }
};
