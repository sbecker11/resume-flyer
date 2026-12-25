/**
 * Developer diagnostics for scene/listing sync: injectable test scripts, recorded event
 * data, and the analysis reports built from it. Not used by the résumé UI.
 */
import fs from 'fs/promises';
import path from 'path';
import express from 'express';
import { reportError } from '../utils/errorReporting.mjs';
import { getBackendPort, getViteDevPort } from './devPorts.mjs';
import { sendRouteError } from './sendRouteError.mjs';

const PROJECT_ROOT = process.cwd();
const EVENT_DATA_DIR = path.resolve(PROJECT_ROOT, 'event-data');
const ANALYSIS_REPORTS_DIR = path.resolve(PROJECT_ROOT, 'analysis-reports');

const router = express.Router();

// === AUTOMATED BIDIRECTIONAL SYNC FIX ===

// Serve the auto-bidirectional fix script
router.get('/auto-bidirectional-fix', (req, res) => {
    const script = `
// AUTO BIDIRECTIONAL FIX - Automatically loads when page loads
// This script will automatically run when you click any rDiv

(function() {
    // Wait for DOM to be ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeAutoBidirectionalFix);
    } else {
        initializeAutoBidirectionalFix();
    }
    
    function initializeAutoBidirectionalFix() {
        console.log('🤖 AUTO BIDIRECTIONAL FIX: Initializing...');
        
        // Wait a bit for app components to load
        setTimeout(() => {
            setupAutomaticBidirectionalSync();
        }, 2000);
    }
    
    function setupAutomaticBidirectionalSync() {
        console.log('🤖 AUTO BIDIRECTIONAL FIX: Setting up automatic sync...');
        
        // Function to apply the fix to all resume divs
        function applyFixToResumeDivs() {
            const resumeDivs = document.querySelectorAll('.biz-resume-div');
            const sceneContainer = document.getElementById('scene-container');
            
            if (resumeDivs.length === 0 || !sceneContainer) {
                console.log('🤖 AUTO FIX: Waiting for elements to load...');
                setTimeout(applyFixToResumeDivs, 1000);
                return;
            }
            
            console.log('🤖 AUTO FIX: Found ' + resumeDivs.length + ' resume divs, applying automatic fix...');
            
            resumeDivs.forEach(rDiv => {
                const jobNumber = parseInt(rDiv.getAttribute('data-job-number'));
                
                // Remove existing listeners by cloning
                const newRDiv = rDiv.cloneNode(true);
                rDiv.parentNode.replaceChild(newRDiv, rDiv);
                
                // Add the automatic bidirectional sync
                newRDiv.addEventListener('click', function(event) {
                    console.log('🎯 AUTO SYNC: Clicked rDiv job ' + jobNumber);
                    
                    // Find target cDiv with multiple strategies
                    const targetCDiv = document.querySelector('#biz-card-div-' + jobNumber) ||
                                      document.querySelector('#biz-card-div-' + jobNumber + '-clone') ||
                                      document.querySelector('[data-job-number="' + jobNumber + '"].biz-card-div');
                    
                    if (!targetCDiv) {
                        console.log('❌ AUTO SYNC: No cDiv found for job ' + jobNumber);
                        return;
                    }
                    
                    console.log('✅ AUTO SYNC: Found target cDiv: ' + targetCDiv.id);
                    
                    // Update selection state
                    if (window.selectionManager) {
                        try {
                            window.selectionManager.selectJobNumber(jobNumber, 'auto-bidirectional-fix');
                        } catch (error) {
                            console.log('⚠️ AUTO SYNC: Selection update failed: ' + error.message);
                        }
                    }
                    
                    // Apply selected styling
                    document.querySelectorAll('.biz-resume-div').forEach(div => {
                        div.classList.remove('selected');
                    });
                    newRDiv.classList.add('selected');
                    
                    // AUTOMATIC SCROLL TO CENTER THE cDiv
                    const sceneRect = sceneContainer.getBoundingClientRect();
                    const cDivRect = targetCDiv.getBoundingClientRect();
                    
                    const scrollTop = sceneContainer.scrollTop + (cDivRect.top - sceneRect.top) - (sceneRect.height / 2) + (cDivRect.height / 2);
                    
                    console.log('🔄 AUTO SYNC: Scrolling to center job ' + jobNumber + ' (position ' + Math.round(scrollTop) + 'px)');
                    
                    sceneContainer.scrollTo({
                        top: scrollTop,
                        behavior: 'smooth'
                    });
                    
                    // Verify the sync worked
                    setTimeout(() => {
                        const finalCDivRect = targetCDiv.getBoundingClientRect();
                        const finalSceneRect = sceneContainer.getBoundingClientRect();
                        const isVisible = finalCDivRect.top >= finalSceneRect.top && 
                                         finalCDivRect.bottom <= finalSceneRect.bottom;
                        
                        if (isVisible) {
                            console.log('✅ AUTO SYNC SUCCESS: Job ' + jobNumber + ' cDiv is now visible and centered!');
                        } else {
                            console.log('⚠️ AUTO SYNC PARTIAL: Job ' + jobNumber + ' cDiv scrolled but not fully centered');
                        }
                    }, 1000);
                });
            });
            
            console.log('🎉 AUTO BIDIRECTIONAL FIX: All resume divs now have automatic sync!');
            console.log('🎯 Click any resume item to see automatic bidirectional synchronization');
        }
        
        // Start applying the fix
        applyFixToResumeDivs();
        
        // Also watch for new resume divs being added dynamically
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                mutation.addedNodes.forEach((node) => {
                    if (node.classList && node.classList.contains('biz-resume-div')) {
                        console.log('🤖 AUTO FIX: New resume div detected, applying fix...');
                        setTimeout(applyFixToResumeDivs, 100);
                    }
                });
            });
        });
        
        observer.observe(document.body, { childList: true, subtree: true });
    }
    
    console.log('🤖 AUTO BIDIRECTIONAL FIX: Loaded and ready!');
})();
`;
    res.setHeader('Content-Type', 'application/javascript');
    res.send(script);
});

// === AUTOMATED EVENT RECORDING AND ANALYSIS SYSTEM ===

// Serve the automated testing script automatically when requested
router.get('/automated-test-script', (req, res) => {
    const script = `
// AUTOMATED BIDIRECTIONAL SYNC TESTER - Auto-injected by server
(function() {
    console.log('🤖 SERVER-INJECTED AUTOMATED TESTER LOADING...');
    
    let isRecording = false;
    let testData = null;
    let startTime = null;
    
    // Automatically detect rDiv clicks
    document.addEventListener('click', function(event) {
        const resumeDiv = event.target.closest('.biz-resume-div');
        if (resumeDiv && !isRecording) {
            const jobNumber = parseInt(resumeDiv.getAttribute('data-job-number'));
            startAutomatedTest(jobNumber, event);
        }
    }, true);
    
    // ESC key to stop
    document.addEventListener('keydown', function(event) {
        if (event.key === 'Escape' && isRecording) {
            event.preventDefault();
            stopAutomatedTest();
        }
    }, true);
    
    function startAutomatedTest(jobNumber, clickEvent) {
        isRecording = true;
        startTime = Date.now();
        
        testData = {
            sessionId: 'server-injected-' + Date.now(),
            startTime: new Date().toISOString(),
            triggeredByJob: jobNumber,
            trigger: {
                type: 'rDiv',
                jobNumber: jobNumber,
                coordinates: { x: clickEvent.clientX, y: clickEvent.clientY }
            },
            apiCalls: [],
            scrollEvents: [],
            stateSnapshots: []
        };
        
        console.log('🎬 SERVER-AUTOMATED TEST STARTED - Job ' + jobNumber);
        
        // Monitor API calls
        if (window.selectionManager && window.selectionManager.selectJobNumber) {
            const orig = window.selectionManager.selectJobNumber.bind(window.selectionManager);
            window.selectionManager.selectJobNumber = function(job, source) {
                if (isRecording) {
                    console.log('📞 API: selectJobNumber(' + job + ', "' + source + '")');
                    testData.apiCalls.push({
                        function: 'selectJobNumber',
                        jobNumber: job,
                        source: source,
                        timestamp: Date.now()
                    });
                }
                return orig(job, source);
            };
        }
        
        // Monitor scrolling
        const sceneContainer = document.getElementById('scene-container');
        if (sceneContainer) {
            const initialScroll = sceneContainer.scrollTop;
            const checkScroll = () => {
                if (!isRecording) return;
                const currentScroll = sceneContainer.scrollTop;
                const delta = Math.abs(currentScroll - initialScroll);
                if (delta > 10) {
                    console.log('📜 SCROLL: Scene container scrolled ' + delta + 'px');
                    testData.scrollEvents.push({
                        container: 'scene-container',
                        delta: delta,
                        timestamp: Date.now()
                    });
                }
                setTimeout(checkScroll, 200);
            };
            setTimeout(checkScroll, 100);
        }
        
        // Auto-stop after 5 seconds
        setTimeout(() => {
            if (isRecording) stopAutomatedTest();
        }, 5000);
    }
    
    async function stopAutomatedTest() {
        if (!isRecording) return;
        isRecording = false;
        
        testData.endTime = new Date().toISOString();
        testData.duration = Date.now() - startTime;
        
        console.log('⏹️ AUTOMATED TEST STOPPED');
        console.log('📊 Captured: ' + testData.apiCalls.length + ' API calls, ' + testData.scrollEvents.length + ' scroll events');
        
        // Simple analysis
        const hasAPI = testData.apiCalls.length > 0;
        const hasCorrectSource = testData.apiCalls.some(call => call.source && call.source.includes('Resume'));
        const hasScroll = testData.scrollEvents.length > 0;
        
        console.log('🔬 ANALYSIS:');
        console.log('   API Call: ' + (hasAPI ? '✅' : '❌'));
        console.log('   Correct Source: ' + (hasCorrectSource ? '✅' : '❌')); 
        console.log('   Scrolling: ' + (hasScroll ? '✅' : '❌'));
        
        const score = [hasAPI, hasCorrectSource, hasScroll].filter(Boolean).length;
        const result = score >= 2 ? 'SUCCESS' : 'FAILURE';
        
        console.log('🎯 RESULT: ' + result + ' (' + Math.round(score/3*100) + '%)');
        
        // Send to server automatically
        try {
            const response = await fetch('/api/event-data', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(testData)
            });
            
            if (response.ok) {
                console.log('✅ Results automatically sent to server');
                console.log('📊 View analysis at: http://localhost:${getBackendPort()}/analysis-dashboard');
            }
        } catch (error) {
            console.log('⚠️ Could not send to server: ' + error.message);
        }
    }
    
    console.log('✅ SERVER-INJECTED AUTOMATED TESTER READY');
    console.log('🎯 Click any rDiv to automatically start test');
    console.log('⏹️ Press ESC to stop and get results');
})();
`;
    
    res.setHeader('Content-Type', 'application/javascript');
    res.send(script);
});

// Auto-inject the testing script into the main page
router.get('/auto-inject-test-script', (req, res) => {
    const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <title>Auto-Inject Test Script</title>
    </head>
    <body>
        <h1>Loading Automated Test Script...</h1>
        <script>
            // Auto-load the test script
            const script = document.createElement('script');
            script.src = '/automated-test-script';
            document.head.appendChild(script);
            
            // Redirect to main app after loading
            setTimeout(() => {
                window.location.href = 'http://localhost:${getViteDevPort()}';
            }, 1000);
        </script>
    </body>
    </html>
    `;
    
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
});

// Initialize event data directories
export async function initializeEventDataDirectories() {
    try {
        await fs.mkdir(EVENT_DATA_DIR, { recursive: true });
        await fs.mkdir(ANALYSIS_REPORTS_DIR, { recursive: true });
        console.log('📁 Event data directories initialized');
    } catch (error) {
        reportError(error, '[server] Failed to initialize event data directories', 'Continuing startup; event-data and analysis routes will fail until the directories can be created');
    }
}

// Automated rDiv-cDiv Synchronization Analysis Engine
class SynchronizationAnalyzer {
    constructor() {
        this.testCriteria = {
            trigger: { weight: 0.15, description: 'Valid rDiv click detection' },
            apiCall: { weight: 0.25, description: 'selectJobNumber API called correctly' },
            sourceParam: { weight: 0.20, description: 'Correct source parameter used' },
            scrollBehavior: { weight: 0.25, description: 'Scene container scrolled appropriately' },
            targetVisibility: { weight: 0.15, description: 'Target cDiv scrolled into view' }
        };
    }

    analyzeEventData(eventData) {
        console.log('🔬 Starting automated synchronization analysis...');
        
        const analysis = {
            sessionId: eventData.sessionId,
            timestamp: new Date().toISOString(),
            testResults: {},
            overallScore: 0,
            determination: 'UNKNOWN',
            issues: [],
            recommendations: []
        };

        // Test 1: Trigger Analysis
        analysis.testResults.trigger = this.analyzeTrigger(eventData);
        
        // Test 2: API Call Analysis  
        analysis.testResults.apiCall = this.analyzeAPICalls(eventData);
        
        // Test 3: Source Parameter Analysis
        analysis.testResults.sourceParam = this.analyzeSourceParameters(eventData);
        
        // Test 4: Scroll Behavior Analysis
        analysis.testResults.scrollBehavior = this.analyzeScrollBehavior(eventData);
        
        // Test 5: Target Visibility Analysis
        analysis.testResults.targetVisibility = this.analyzeTargetVisibility(eventData);

        // Calculate overall score and determination
        this.calculateOverallResult(analysis);
        
        // Generate issues and recommendations
        this.generateRecommendations(analysis);

        console.log(`🎯 Analysis complete: ${analysis.determination} (${analysis.overallScore}%)`);
        return analysis;
    }

    analyzeTrigger(eventData) {
        const trigger = eventData.trigger || eventData.initialClick;
        
        if (!trigger) {
            return {
                passed: false,
                score: 0,
                details: 'No trigger event detected',
                rawData: null
            };
        }

        const isValidRDiv = trigger.type === 'rDiv' || 
                           (trigger.element && trigger.element.className?.includes('resume'));
        
        const hasJobNumber = trigger.jobNumber && !isNaN(parseInt(trigger.jobNumber));
        
        return {
            passed: isValidRDiv && hasJobNumber,
            score: (isValidRDiv && hasJobNumber) ? 100 : 0,
            details: `${trigger.type || 'unknown'} click on Job ${trigger.jobNumber}`,
            rawData: {
                triggerType: trigger.type,
                jobNumber: trigger.jobNumber,
                coordinates: trigger.coordinates,
                semanticArea: trigger.semanticArea || trigger.clickLocation
            }
        };
    }

    analyzeAPICalls(eventData) {
        const apiCalls = eventData.apiCalls || [];
        const targetJob = eventData.trigger?.jobNumber || eventData.triggeredByJob;
        
        if (!targetJob) {
            return {
                passed: false,
                score: 0,
                details: 'No target job number identified',
                rawData: { totalCalls: apiCalls.length }
            };
        }

        // Look for selectJobNumber call with correct job number
        const selectCalls = apiCalls.filter(call => 
            call.function === 'selectJobNumber' && 
            parseInt(call.jobNumber || call.parameters?.jobNumber) === parseInt(targetJob)
        );

        const hasCorrectCall = selectCalls.length > 0;
        
        return {
            passed: hasCorrectCall,
            score: hasCorrectCall ? 100 : 0,
            details: hasCorrectCall 
                ? `selectJobNumber(${targetJob}) called successfully`
                : `selectJobNumber(${targetJob}) not called`,
            rawData: {
                totalAPICalls: apiCalls.length,
                selectJobNumberCalls: selectCalls.length,
                targetJob: targetJob,
                allCalls: apiCalls.map(call => ({
                    function: call.function,
                    jobNumber: call.jobNumber || call.parameters?.jobNumber,
                    source: call.source || call.parameters?.source
                }))
            }
        };
    }

    analyzeSourceParameters(eventData) {
        const apiCalls = eventData.apiCalls || [];
        const targetJob = eventData.trigger?.jobNumber || eventData.triggeredByJob;
        
        const relevantCalls = apiCalls.filter(call => 
            call.function === 'selectJobNumber' && 
            parseInt(call.jobNumber || call.parameters?.jobNumber) === parseInt(targetJob)
        );

        if (relevantCalls.length === 0) {
            return {
                passed: false,
                score: 0,
                details: 'No relevant API calls found for source analysis',
                rawData: { relevantCalls: 0 }
            };
        }

        // Check for correct source parameter (should include ResumeListController for rDiv clicks)
        const hasCorrectSource = relevantCalls.some(call => {
            const source = call.source || call.parameters?.source || '';
            return source.includes('ResumeListController') || source.includes('handleBizResumeDivClickEvent');
        });

        const sourceUsed = relevantCalls[0]?.source || relevantCalls[0]?.parameters?.source || 'unknown';

        return {
            passed: hasCorrectSource,
            score: hasCorrectSource ? 100 : 0,
            details: hasCorrectSource 
                ? `Correct source parameter: ${sourceUsed}`
                : `Incorrect source parameter: ${sourceUsed}`,
            rawData: {
                expectedSource: 'ResumeListController',
                actualSource: sourceUsed,
                allSources: relevantCalls.map(call => call.source || call.parameters?.source)
            }
        };
    }

    analyzeScrollBehavior(eventData) {
        const scrollEvents = eventData.scrollEvents || [];
        const stateSnapshots = eventData.stateSnapshots || eventData.domSnapshots || [];
        
        // Check if scene container scrolled (expected for rDiv click)
        let sceneScrolled = false;
        let scrollDelta = 0;

        // Method 1: Check scroll events
        const sceneScrollEvents = scrollEvents.filter(event => 
            event.container === 'scene-container' || 
            event.container === 'sceneContainer'
        );

        if (sceneScrollEvents.length > 0) {
            const maxDelta = Math.max(...sceneScrollEvents.map(event => Math.abs(event.delta)));
            sceneScrolled = maxDelta > 10;
            scrollDelta = maxDelta;
        }

        // Method 2: Check state snapshots for scroll position changes
        if (!sceneScrolled && stateSnapshots.length >= 2) {
            const firstSnapshot = stateSnapshots[0];
            const lastSnapshot = stateSnapshots[stateSnapshots.length - 1];
            
            const initialScroll = firstSnapshot.scrollPositions?.sceneContainer?.scrollTop || 
                                 firstSnapshot.systemState?.scrollPositions?.sceneContainer?.scrollTop || 0;
            const finalScroll = lastSnapshot.scrollPositions?.sceneContainer?.scrollTop || 
                               lastSnapshot.systemState?.scrollPositions?.sceneContainer?.scrollTop || 0;
            
            scrollDelta = Math.abs(finalScroll - initialScroll);
            sceneScrolled = scrollDelta > 10;
        }

        return {
            passed: sceneScrolled,
            score: sceneScrolled ? 100 : 0,
            details: sceneScrolled 
                ? `Scene container scrolled ${Math.round(scrollDelta)}px`
                : `Scene container did not scroll (delta: ${Math.round(scrollDelta)}px)`,
            rawData: {
                scrollEvents: sceneScrollEvents.length,
                scrollDelta: scrollDelta,
                totalScrollEvents: scrollEvents.length,
                hasStateSnapshots: stateSnapshots.length > 0
            }
        };
    }

    analyzeTargetVisibility(eventData) {
        const targetJob = eventData.trigger?.jobNumber || eventData.triggeredByJob;
        const finalSnapshot = eventData.stateSnapshots?.[eventData.stateSnapshots.length - 1] || 
                             eventData.domSnapshots?.[eventData.domSnapshots.length - 1] ||
                             eventData.finalState;

        if (!targetJob || !finalSnapshot) {
            return {
                passed: false,
                score: 0,
                details: 'Insufficient data for visibility analysis',
                rawData: { targetJob, hasSnapshot: !!finalSnapshot }
            };
        }

        // Look for target cDiv in visible elements
        let targetVisible = false;
        let visibilityPercentage = 0;
        let headersVisible = 0;

        // Check different data structures
        const visibleElements = finalSnapshot.visibleElements || finalSnapshot.elementsInView;
        
        if (visibleElements) {
            const targetCDiv = visibleElements.cardDivs?.find(card => 
                parseInt(card.jobNumber) === parseInt(targetJob)
            ) || visibleElements.cDiv;

            if (targetCDiv) {
                visibilityPercentage = targetCDiv.visibilityPercentage || 0;
                targetVisible = visibilityPercentage >= 50;
                
                // Count visible headers
                if (targetCDiv.headers) {
                    headersVisible = targetCDiv.headers.filter(header => 
                        header.visible || header.visibilityPercentage >= 50
                    ).length;
                }
            }
        }

        const passed = targetVisible && headersVisible > 0;

        return {
            passed: passed,
            score: passed ? 100 : (targetVisible ? 75 : 0),
            details: passed 
                ? `Target cDiv visible (${visibilityPercentage}%) with ${headersVisible} visible headers`
                : `Target cDiv not sufficiently visible (${visibilityPercentage}%, ${headersVisible} headers)`,
            rawData: {
                targetJob: targetJob,
                visibilityPercentage: visibilityPercentage,
                headersVisible: headersVisible,
                targetFound: !!visibleElements
            }
        };
    }

    calculateOverallResult(analysis) {
        let weightedScore = 0;
        
        Object.keys(this.testCriteria).forEach(testKey => {
            const test = analysis.testResults[testKey];
            const criteria = this.testCriteria[testKey];
            
            if (test) {
                weightedScore += (test.score / 100) * criteria.weight;
            }
        });

        analysis.overallScore = Math.round(weightedScore * 100);

        // Determine result based on score
        if (analysis.overallScore >= 85) {
            analysis.determination = 'SUCCESS - Bidirectional sync working correctly';
        } else if (analysis.overallScore >= 70) {
            analysis.determination = 'PARTIAL SUCCESS - Minor issues detected';
        } else if (analysis.overallScore >= 50) {
            analysis.determination = 'FAILURE - Significant synchronization problems';
        } else {
            analysis.determination = 'CRITICAL FAILURE - Bidirectional sync not functioning';
        }
    }

    generateRecommendations(analysis) {
        const issues = [];
        const recommendations = [];

        Object.keys(analysis.testResults).forEach(testKey => {
            const test = analysis.testResults[testKey];
            const criteria = this.testCriteria[testKey];
            
            if (!test.passed) {
                issues.push(`${criteria.description}: ${test.details}`);
                
                // Generate specific recommendations
                switch(testKey) {
                    case 'trigger':
                        recommendations.push('Verify rDiv click detection is working properly');
                        break;
                    case 'apiCall':
                        recommendations.push('Check if selectionManager.selectJobNumber is being called');
                        break;
                    case 'sourceParam':
                        recommendations.push('Verify ResumeListController is passing correct source parameter');
                        break;
                    case 'scrollBehavior':
                        recommendations.push('Check if scene container scroll functionality is implemented');
                        break;
                    case 'targetVisibility':
                        recommendations.push('Verify target cDiv is being scrolled into view correctly');
                        break;
                }
            }
        });

        analysis.issues = issues;
        analysis.recommendations = recommendations;
    }
}

// POST /api/event-data - Receive and automatically analyze event data
router.post('/api/event-data', async (req, res) => {
    try {
        const eventData = req.body;
        
        if (!eventData.sessionId) {
            eventData.sessionId = `session-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        }

        console.log(`📊 Received event data for automated analysis: ${eventData.sessionId}`);

        // Save raw event data
        const eventDataFilename = `event-${eventData.sessionId}.json`;
        const eventDataPath = path.resolve(EVENT_DATA_DIR, eventDataFilename);
        await fs.writeFile(eventDataPath, JSON.stringify(eventData, null, 2));

        // Perform automated analysis
        const analyzer = new SynchronizationAnalyzer();
        const analysisResult = analyzer.analyzeEventData(eventData);

        // Save analysis report
        const reportFilename = `analysis-${eventData.sessionId}.json`;
        const reportPath = path.resolve(ANALYSIS_REPORTS_DIR, reportFilename);
        await fs.writeFile(reportPath, JSON.stringify(analysisResult, null, 2));

        // Generate human-readable report
        const humanReport = generateHumanReadableReport(analysisResult);
        const humanReportPath = path.resolve(ANALYSIS_REPORTS_DIR, `report-${eventData.sessionId}.txt`);
        await fs.writeFile(humanReportPath, humanReport);

        console.log(`✅ Analysis complete: ${analysisResult.determination}`);
        console.log(`📄 Reports saved: ${reportFilename}, report-${eventData.sessionId}.txt`);

        res.json({
            success: true,
            sessionId: eventData.sessionId,
            analysis: analysisResult,
            files: {
                eventData: eventDataFilename,
                analysisReport: reportFilename,
                humanReport: `report-${eventData.sessionId}.txt`
            }
        });

    } catch (error) {
        sendRouteError(res, error, 'POST event-data', {
            body: { error: 'Failed to process event data', details: error.message },
            remedy: 'Responding 500; event data or analysis report may be partially written',
        });
    }
});

// GET /api/analysis/:sessionId - Retrieve analysis results
router.get('/api/analysis/:sessionId', async (req, res) => {
    try {
        const sessionId = req.params.sessionId;
        const reportPath = path.resolve(ANALYSIS_REPORTS_DIR, `analysis-${sessionId}.json`);
        
        const analysisData = await fs.readFile(reportPath, 'utf-8');
        const analysis = JSON.parse(analysisData);
        
        res.json(analysis);
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'Analysis not found' });
        } else {
            sendRouteError(res, error, 'GET analysis', { message: 'Failed to retrieve analysis' });
        }
    }
});

// GET /analysis-dashboard - HTML dashboard for viewing all analyses
router.get('/analysis-dashboard', async (req, res) => {
    try {
        const reportFiles = await fs.readdir(ANALYSIS_REPORTS_DIR);
        const analysisFiles = reportFiles.filter(file => file.startsWith('analysis-') && file.endsWith('.json'));
        
        const analyses = [];
        for (const filename of analysisFiles.slice(-20)) { // Last 20 analyses
            try {
                const filePath = path.resolve(ANALYSIS_REPORTS_DIR, filename);
                const analysisData = await fs.readFile(filePath, 'utf-8');
                const analysis = JSON.parse(analysisData);
                analyses.push({
                    filename: filename,
                    sessionId: analysis.sessionId,
                    timestamp: analysis.timestamp,
                    determination: analysis.determination,
                    overallScore: analysis.overallScore
                });
            } catch (err) {
                console.warn(`Failed to read analysis file ${filename}:`, err.message);
            }
        }

        analyses.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        const html = generateAnalysisDashboardHTML(analyses);
        res.setHeader('Content-Type', 'text/html');
        res.send(html);

    } catch (error) {
        sendRouteError(res, error, 'GET analysis-dashboard', { html: 'Failed to generate analysis dashboard' });
    }
});

function generateHumanReadableReport(analysis) {
    const lines = [];
    
    lines.push('='.repeat(60));
    lines.push('BIDIRECTIONAL SYNCHRONIZATION ANALYSIS REPORT');
    lines.push('='.repeat(60));
    lines.push('');
    lines.push(`Session ID: ${analysis.sessionId}`);
    lines.push(`Timestamp: ${analysis.timestamp}`);
    lines.push(`Overall Score: ${analysis.overallScore}%`);
    lines.push(`Determination: ${analysis.determination}`);
    lines.push('');
    
    lines.push('DETAILED TEST RESULTS:');
    lines.push('-'.repeat(40));
    
    Object.keys(analysis.testResults).forEach(testKey => {
        const test = analysis.testResults[testKey];
        const status = test.passed ? '✅ PASS' : '❌ FAIL';
        lines.push(`${status} ${testKey.toUpperCase()}: ${test.details} (${test.score}%)`);
    });
    
    if (analysis.issues.length > 0) {
        lines.push('');
        lines.push('ISSUES IDENTIFIED:');
        lines.push('-'.repeat(40));
        analysis.issues.forEach((issue, index) => {
            lines.push(`${index + 1}. ${issue}`);
        });
    }
    
    if (analysis.recommendations.length > 0) {
        lines.push('');
        lines.push('RECOMMENDATIONS:');
        lines.push('-'.repeat(40));
        analysis.recommendations.forEach((rec, index) => {
            lines.push(`${index + 1}. ${rec}`);
        });
    }
    
    lines.push('');
    lines.push('='.repeat(60));
    
    return lines.join('\n');
}

function generateAnalysisDashboardHTML(analyses) {
    return `
    <!DOCTYPE html>
    <html>
    <head>
        <title>Bidirectional Sync Analysis Dashboard</title>
        <style>
            body { font-family: Arial, sans-serif; margin: 20px; background: #f5f5f5; }
            .header { background: #2c3e50; color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
            .analysis-list { background: white; border-radius: 8px; padding: 20px; }
            .analysis-item { 
                border: 1px solid #ddd; margin: 10px 0; padding: 15px; border-radius: 5px;
                display: flex; justify-content: space-between; align-items: center;
            }
            .success { border-left: 4px solid #27ae60; }
            .partial { border-left: 4px solid #f39c12; }
            .failure { border-left: 4px solid #e74c3c; }
            .score { font-size: 1.2em; font-weight: bold; }
            .btn { padding: 8px 12px; border: none; border-radius: 4px; cursor: pointer; text-decoration: none; }
            .btn-view { background: #3498db; color: white; }
        </style>
    </head>
    <body>
        <div class="header">
            <h1>🔬 Bidirectional Sync Analysis Dashboard</h1>
            <p>Automated analysis results for rDiv-cDiv synchronization tests</p>
        </div>
        
        <div class="analysis-list">
            <h2>Recent Analysis Results</h2>
            ${analyses.length === 0 ? 
                '<p>No analyses available yet. Run a test to see results here.</p>' :
                analyses.map(analysis => {
                    const cssClass = analysis.overallScore >= 85 ? 'success' : 
                                   analysis.overallScore >= 70 ? 'partial' : 'failure';
                    const scoreColor = analysis.overallScore >= 85 ? '#27ae60' : 
                                     analysis.overallScore >= 70 ? '#f39c12' : '#e74c3c';
                    
                    return `
                        <div class="analysis-item ${cssClass}">
                            <div>
                                <strong>${analysis.sessionId}</strong><br>
                                <small>${new Date(analysis.timestamp).toLocaleString()}</small><br>
                                <em>${analysis.determination}</em>
                            </div>
                            <div style="text-align: right;">
                                <div class="score" style="color: ${scoreColor};">${analysis.overallScore}%</div>
                                <a href="/api/analysis/${analysis.sessionId}" class="btn btn-view" target="_blank">View Details</a>
                            </div>
                        </div>
                    `;
                }).join('')
            }
        </div>
    </body>
    </html>
    `;
}

export default router;
