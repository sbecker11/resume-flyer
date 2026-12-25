/**
 * Developer diagnostics: stored scene/listing sync sessions and their dashboard.
 */
import fs from 'fs/promises';
import path from 'path';
import express from 'express';
import { reportError } from '../utils/errorReporting.mjs';
import { sendRouteError } from './sendRouteError.mjs';

const PROJECT_ROOT = process.cwd();
const SYNC_LOGS_DIR = path.resolve(PROJECT_ROOT, 'sync-logs');
const SYNC_LOGS_INDEX_FILE = path.resolve(SYNC_LOGS_DIR, 'index.json');

const router = express.Router();

// === BIDIRECTIONAL SYNC LOGGING ENDPOINTS ===

// Initialize sync logs directory and index
export async function initializeSyncLogsDirectory() {
    try {
        await fs.mkdir(SYNC_LOGS_DIR, { recursive: true });
        
        // Initialize index file if it doesn't exist
        try {
            await fs.access(SYNC_LOGS_INDEX_FILE);
        } catch {
            const initialIndex = {
                created: new Date().toISOString(),
                totalSessions: 0,
                sessions: []
            };
            await fs.writeFile(SYNC_LOGS_INDEX_FILE, JSON.stringify(initialIndex, null, 2));
            console.log('📝 Created sync logs index file');
        }
    } catch (error) {
        reportError(error, '[server] Failed to initialize sync logs directory', 'Continuing startup; sync-log routes will fail until the directory and index can be created');
    }
}

// Helper function to update the index file
async function updateSyncLogsIndex(sessionData) {
    try {
        const indexData = await fs.readFile(SYNC_LOGS_INDEX_FILE, 'utf-8');
        const index = JSON.parse(indexData);
        
        // Add new session to index
        index.sessions.push({
            sessionId: sessionData.sessionId,
            timestamp: sessionData.sessionStart,
            interactions: sessionData.interactions?.length || 0,
            evaluations: sessionData.evaluations?.length || 0,
            successRate: calculateSuccessRate(sessionData.evaluations),
            filename: `${sessionData.sessionId}.json`
        });
        
        index.totalSessions = index.sessions.length;
        index.lastUpdated = new Date().toISOString();
        
        await fs.writeFile(SYNC_LOGS_INDEX_FILE, JSON.stringify(index, null, 2));
    } catch (error) {
        reportError(error, '[server] Failed to update sync logs index', 'Rethrowing so POST /api/sync-logs responds 500 (the session file was written; index.json is stale)');
        throw error;
    }
}

// Helper function to calculate success rate
function calculateSuccessRate(evaluations) {
    if (!evaluations || evaluations.length === 0) return 0;
    const successful = evaluations.filter(e => e.overall === 'SUCCESS').length;
    return Math.round((successful / evaluations.length) * 100);
}

// POST /api/sync-logs: Save bidirectional sync log data
router.post('/api/sync-logs', async (req, res) => {
    try {
        const logData = req.body;
        
        // Generate session ID if not provided
        if (!logData.sessionId) {
            logData.sessionId = `session-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        }
        
        // Add server-side metadata
        logData.serverMetadata = {
            savedAt: new Date().toISOString(),
            serverVersion: '1.0.0',
            clientIP: req.ip || req.connection.remoteAddress,
            userAgent: req.headers['user-agent']
        };
        
        // Save the log file
        const filename = `${logData.sessionId}.json`;
        const filepath = path.resolve(SYNC_LOGS_DIR, filename);
        await fs.writeFile(filepath, JSON.stringify(logData, null, 2));
        
        // Update the index
        await updateSyncLogsIndex(logData);
        
        console.log(`📝 Saved sync log session: ${logData.sessionId}`);
        console.log(`   📊 ${logData.interactions?.length || 0} interactions, ${logData.evaluations?.length || 0} evaluations`);
        
        res.json({ 
            success: true, 
            sessionId: logData.sessionId,
            filename: filename,
            interactions: logData.interactions?.length || 0,
            evaluations: logData.evaluations?.length || 0
        });
        
    } catch (error) {
        sendRouteError(res, error, 'POST sync-logs', { message: 'Failed to save sync log.' });
    }
});

// GET /api/sync-logs: Get list of all sync log sessions
router.get('/api/sync-logs', async (req, res) => {
    try {
        const indexData = await fs.readFile(SYNC_LOGS_INDEX_FILE, 'utf-8');
        const index = JSON.parse(indexData);
        
        // Sort sessions by timestamp (newest first)
        index.sessions.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        
        res.json(index);
        
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.json({ totalSessions: 0, sessions: [] });
        } else {
            sendRouteError(res, error, 'GET sync-logs', { message: 'Failed to get sync logs index.' });
        }
    }
});

// GET /api/sync-logs/:sessionId: Get specific sync log session
router.get('/api/sync-logs/:sessionId', async (req, res) => {
    try {
        const sessionId = req.params.sessionId;
        const filename = `${sessionId}.json`;
        const filepath = path.resolve(SYNC_LOGS_DIR, filename);
        
        const logData = await fs.readFile(filepath, 'utf-8');
        const parsedLog = JSON.parse(logData);
        
        res.json(parsedLog);
        
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'Sync log session not found.' });
        } else {
            sendRouteError(res, error, 'GET sync-logs session', { message: 'Failed to get sync log session.' });
        }
    }
});

// DELETE /api/sync-logs/:sessionId: Delete specific sync log session
router.delete('/api/sync-logs/:sessionId', async (req, res) => {
    try {
        const sessionId = req.params.sessionId;
        const filename = `${sessionId}.json`;
        const filepath = path.resolve(SYNC_LOGS_DIR, filename);
        
        // Delete the log file
        await fs.unlink(filepath);
        
        // Update the index by removing the session
        const indexData = await fs.readFile(SYNC_LOGS_INDEX_FILE, 'utf-8');
        const index = JSON.parse(indexData);
        
        index.sessions = index.sessions.filter(session => session.sessionId !== sessionId);
        index.totalSessions = index.sessions.length;
        index.lastUpdated = new Date().toISOString();
        
        await fs.writeFile(SYNC_LOGS_INDEX_FILE, JSON.stringify(index, null, 2));
        
        console.log(`🗑️ Deleted sync log session: ${sessionId}`);
        res.json({ success: true, deletedSessionId: sessionId });
        
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'Sync log session not found.' });
        } else {
            sendRouteError(res, error, 'DELETE sync-logs session', {
                message: 'Failed to delete sync log session.',
                remedy: 'Responding 500; the session file may be deleted while index.json still lists it',
            });
        }
    }
});

// GET /sync-logs-dashboard: HTML dashboard for viewing sync logs
router.get('/sync-logs-dashboard', async (req, res) => {
    try {
        const indexData = await fs.readFile(SYNC_LOGS_INDEX_FILE, 'utf-8');
        const index = JSON.parse(indexData);
        
        const html = generateSyncLogsDashboard(index);
        res.setHeader('Content-Type', 'text/html');
        res.send(html);
        
    } catch (error) {
        sendRouteError(res, error, 'GET sync-logs-dashboard', {
            html: `
            <html>
                <head><title>Sync Logs Dashboard Error</title></head>
                <body>
                    <h1>Error Loading Dashboard</h1>
                    <p>${error.message}</p>
                </body>
            </html>
        `,
        });
    }
});

// Helper function to generate sync logs dashboard HTML
function generateSyncLogsDashboard(index) {
    const sessions = index.sessions || [];
    const totalSessions = sessions.length;
    const avgSuccessRate = totalSessions > 0 ? 
        Math.round(sessions.reduce((sum, s) => sum + s.successRate, 0) / totalSessions) : 0;
    
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <title>Bidirectional Sync Logs Dashboard</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 20px; background: #f5f5f5; }
                .header { background: #2c3e50; color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
                .stats { display: flex; gap: 20px; margin-bottom: 20px; }
                .stat-card { background: white; padding: 15px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); flex: 1; }
                .stat-number { font-size: 2em; font-weight: bold; color: #3498db; }
                .stat-label { color: #666; }
                .sessions { background: white; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
                .session { padding: 15px; border-bottom: 1px solid #eee; display: flex; justify-content: space-between; align-items: center; }
                .session:last-child { border-bottom: none; }
                .session-info { display: flex; flex-direction: column; }
                .session-id { font-weight: bold; color: #2c3e50; }
                .session-meta { color: #666; font-size: 0.9em; }
                .success-rate { padding: 5px 10px; border-radius: 20px; color: white; font-weight: bold; }
                .success-high { background: #27ae60; }
                .success-medium { background: #f39c12; }
                .success-low { background: #e74c3c; }
                .actions { display: flex; gap: 10px; }
                .btn { padding: 8px 12px; border: none; border-radius: 4px; cursor: pointer; text-decoration: none; font-size: 0.9em; }
                .btn-view { background: #3498db; color: white; }
                .btn-delete { background: #e74c3c; color: white; }
                .no-sessions { padding: 40px; text-align: center; color: #666; }
            </style>
        </head>
        <body>
            <div class="header">
                <h1>📊 Bidirectional Sync Logs Dashboard</h1>
                <p>Monitor and analyze bidirectional synchronization test results</p>
            </div>
            
            <div class="stats">
                <div class="stat-card">
                    <div class="stat-number">${totalSessions}</div>
                    <div class="stat-label">Total Sessions</div>
                </div>
                <div class="stat-card">
                    <div class="stat-number">${avgSuccessRate}%</div>
                    <div class="stat-label">Average Success Rate</div>
                </div>
                <div class="stat-card">
                    <div class="stat-number">${sessions.reduce((sum, s) => sum + s.interactions, 0)}</div>
                    <div class="stat-label">Total Interactions</div>
                </div>
            </div>
            
            <div class="sessions">
                ${sessions.length === 0 ? 
                    '<div class="no-sessions">No sync log sessions found.<br>Start testing bidirectional sync to see results here.</div>' :
                    sessions.map(session => `
                        <div class="session">
                            <div class="session-info">
                                <div class="session-id">${session.sessionId}</div>
                                <div class="session-meta">
                                    ${new Date(session.timestamp).toLocaleString()} • 
                                    ${session.interactions} interactions • 
                                    ${session.evaluations} evaluations
                                </div>
                            </div>
                            <div style="display: flex; align-items: center; gap: 15px;">
                                <div class="success-rate ${session.successRate >= 80 ? 'success-high' : session.successRate >= 50 ? 'success-medium' : 'success-low'}">
                                    ${session.successRate}%
                                </div>
                                <div class="actions">
                                    <a href="/api/sync-logs/${session.sessionId}" class="btn btn-view" target="_blank">View JSON</a>
                                    <button onclick="deleteSession('${session.sessionId}')" class="btn btn-delete">Delete</button>
                                </div>
                            </div>
                        </div>
                    `).join('')
                }
            </div>
            
            <script>
                function deleteSession(sessionId) {
                    if (confirm('Are you sure you want to delete session ' + sessionId + '?')) {
                        fetch('/api/sync-logs/' + sessionId, { method: 'DELETE' })
                            .then(response => response.json())
                            .then(result => {
                                if (result.success) {
                                    location.reload();
                                } else {
                                    alert('Failed to delete session: ' + (result.error || 'Unknown error'));
                                }
                            })
                            .catch(error => {
                                alert('Error deleting session: ' + error.message);
                            });
                    }
                }
            </script>
        </body>
        </html>
    `;
}

export default router;
