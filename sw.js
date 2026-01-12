/**
 * MedFix Service Worker
 * Enables offline functionality and caching
 */

const CACHE_NAME = 'medfix-v1';
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/styles.css',
    '/app.js',
    '/manifest.json'
];

// Install event - cache static assets
self.addEventListener('install', (event) => {
    console.log('Service Worker: Installing...');

    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('Service Worker: Caching static assets');
                return cache.addAll(STATIC_ASSETS);
            })
            .then(() => {
                console.log('Service Worker: Install complete');
                return self.skipWaiting();
            })
    );
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
    console.log('Service Worker: Activating...');

    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => name !== CACHE_NAME)
                        .map((name) => {
                            console.log('Service Worker: Deleting old cache:', name);
                            return caches.delete(name);
                        })
                );
            })
            .then(() => {
                console.log('Service Worker: Activation complete');
                return self.clients.claim();
            })
    );
});

// Fetch event - serve from cache, fallback to network
self.addEventListener('fetch', (event) => {
    // Skip non-GET requests
    if (event.request.method !== 'GET') {
        return;
    }

    // Skip cross-origin requests (like Health Canada API)
    if (!event.request.url.startsWith(self.location.origin)) {
        return;
    }

    event.respondWith(
        caches.match(event.request)
            .then((cachedResponse) => {
                if (cachedResponse) {
                    // Return cached version
                    return cachedResponse;
                }

                // Fetch from network
                return fetch(event.request)
                    .then((networkResponse) => {
                        // Don't cache if not successful
                        if (!networkResponse || networkResponse.status !== 200) {
                            return networkResponse;
                        }

                        // Clone the response (it can only be consumed once)
                        const responseToCache = networkResponse.clone();

                        // Add to cache
                        caches.open(CACHE_NAME)
                            .then((cache) => {
                                cache.put(event.request, responseToCache);
                            });

                        return networkResponse;
                    })
                    .catch(() => {
                        // Network failed, try to return offline page
                        if (event.request.mode === 'navigate') {
                            return caches.match('/index.html');
                        }
                        return null;
                    });
            })
    );
});

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
    console.log('Service Worker: Notification clicked:', event.action);

    event.notification.close();

    const action = event.action;
    const notificationData = event.notification.data || {};

    if (action === 'taken') {
        // Log dose as taken
        self.clients.matchAll({ type: 'window' })
            .then((clients) => {
                clients.forEach((client) => {
                    client.postMessage({
                        type: 'DOSE_TAKEN',
                        medicationId: notificationData.medicationId,
                        scheduledTime: notificationData.scheduledTime
                    });
                });
            });
    } else if (action === 'snooze') {
        // Schedule snooze notification (15 minutes)
        const snoozeTime = 15 * 60 * 1000;
        setTimeout(() => {
            self.registration.showNotification(
                event.notification.title,
                {
                    body: '(Snoozed) ' + event.notification.body,
                    icon: event.notification.icon,
                    tag: 'snooze-' + notificationData.medicationId,
                    data: notificationData,
                    requireInteraction: true,
                    actions: [
                        { action: 'taken', title: '✓ Taken' },
                        { action: 'snooze', title: '⏰ Snooze' }
                    ]
                }
            );
        }, snoozeTime);
    } else {
        // Default: Open/focus the app
        event.waitUntil(
            self.clients.matchAll({ type: 'window' })
                .then((clients) => {
                    // Focus existing window if available
                    for (const client of clients) {
                        if (client.url.includes(self.location.origin) && 'focus' in client) {
                            return client.focus();
                        }
                    }
                    // Open new window
                    if (self.clients.openWindow) {
                        return self.clients.openWindow('/');
                    }
                })
        );
    }
});

// Handle push notifications (for future server-side push)
self.addEventListener('push', (event) => {
    console.log('Service Worker: Push received');

    let data = {};
    if (event.data) {
        try {
            data = event.data.json();
        } catch (e) {
            data = { title: 'MedFix', body: event.data.text() };
        }
    }

    const title = data.title || 'MedFix Reminder';
    const options = {
        body: data.body || 'Time to take your medication',
        icon: '💊',
        badge: '💊',
        tag: data.tag || 'medfix-notification',
        data: data,
        requireInteraction: true,
        vibrate: [200, 100, 200],
        actions: [
            { action: 'taken', title: '✓ Taken' },
            { action: 'snooze', title: '⏰ Snooze' }
        ]
    };

    event.waitUntil(
        self.registration.showNotification(title, options)
    );
});

// Periodic sync for refill reminders (where supported)
self.addEventListener('periodicsync', (event) => {
    if (event.tag === 'check-refills') {
        event.waitUntil(checkRefillReminders());
    }
});

async function checkRefillReminders() {
    // This would check medications and send refill reminders
    // Implementation requires access to IndexedDB
    console.log('Service Worker: Checking refill reminders');
}

// Background sync for offline actions
self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-dose-events') {
        event.waitUntil(syncDoseEvents());
    }
});

async function syncDoseEvents() {
    // Sync any pending dose events recorded while offline
    console.log('Service Worker: Syncing dose events');
}

console.log('Service Worker: Loaded');
