def readJsonScalar(String fileName, String fieldPath) {
    return sh(
        returnStdout: true,
        script: "node -e 'const fs=require(\"fs\"); let value=JSON.parse(fs.readFileSync(process.argv[1],\"utf8\")); for (const part of process.argv[2].split(\".\")) value=value?.[part]; if (value !== null && value !== undefined) process.stdout.write(String(value));' '${fileName}' '${fieldPath}'"
    ).trim()
}

def readResolvedPlan(String fileName) {
    return [
        action: readJsonScalar(fileName, 'action'),
        mode: readJsonScalar(fileName, 'mode'),
        dryRun: readJsonScalar(fileName, 'dryRun') == 'true',
        target: [
            commit: readJsonScalar(fileName, 'target.commit'),
            version: readJsonScalar(fileName, 'target.version'),
        ],
        targetIdentity: readJsonScalar(fileName, 'targetIdentity'),
        observedMainSha: readJsonScalar(fileName, 'observedMainSha'),
        observedIntegrationSha: readJsonScalar(fileName, 'observedIntegrationSha'),
        candidateSourceSha: readJsonScalar(fileName, 'candidateSourceSha'),
        firstRelease: readJsonScalar(fileName, 'firstRelease') == 'true',
        releaseRequired: readJsonScalar(fileName, 'releaseRequired') == 'true',
        releaseVersion: readJsonScalar(fileName, 'releaseVersion'),
        releaseTag: readJsonScalar(fileName, 'releaseTag'),
    ]
}

def checkoutCandidate(String stashName, String candidateRef) {
    deleteDir()
    unstash stashName
    if (isUnix()) {
        sh "git init . && git remote add origin git@github.com:YuryYudin/t3code.git && git fetch candidate.bundle ${candidateRef}:refs/remotes/fork-candidate && rm candidate.bundle && git checkout --detach refs/remotes/fork-candidate"
    } else {
        bat "git init . && git remote add origin git@github.com:YuryYudin/t3code.git && git fetch candidate.bundle ${candidateRef}:refs/remotes/fork-candidate && del /q candidate.bundle && git checkout --detach refs/remotes/fork-candidate"
    }
}

def installWorkspace() {
    if (isUnix()) {
        sh 'corepack pnpm install --frozen-lockfile'
    } else {
        bat 'corepack pnpm install --frozen-lockfile'
    }
}

// Stable assembly replaces the built-in workspace with its candidate, so every
// step that reads upstream history fetches it again instead of trusting an
// earlier stage. A target that is no longer on main is fetched by commit.
def fetchUpstream(String commit = '') {
    sh '''
        git remote remove upstream 2>/dev/null || true
        git remote add upstream https://github.com/pingdotgg/t3code.git
        git fetch --prune --no-tags upstream '+refs/heads/main:refs/remotes/upstream/main'
    '''
    if (commit) {
        sh "git cat-file -e '${commit}^{commit}' 2>/dev/null || git fetch --no-tags upstream '${commit}'"
    }
}

// The ops branch carries only this automation. Stages run it from a product checkout with
// these files laid on top, so the scripts' product imports and paths resolve as before.
def stashOps() {
    dir("${env.WORKSPACE}@fork-ops") {
        deleteDir()
        checkout scm
        stash name: 'fork-ops', includes: 'Jenkinsfile,docs/**,scripts/**'
    }
}

def overlayOps() {
    unstash 'fork-ops'
    // Gate status checks and the release prepare see only the product tree.
    sh 'git ls-files --others --exclude-standard -- Jenkinsfile docs scripts >> .git/info/exclude'
}

def checkoutForkWorkspace(boolean fullClean = false) {
    checkout([
        $class: 'GitSCM',
        branches: [[name: 'refs/heads/main']],
        userRemoteConfigs: [[url: 'git@github.com:YuryYudin/t3code.git', credentialsId: 'github-pockeo-ssh']],
    ])
    sh(fullClean ? 'git clean -ffdx' : 'git clean -fdx -e node_modules -- Jenkinsfile docs scripts')
    overlayOps()
}

// An out-of-cycle source may live on any pushed branch, not only main.
def fetchSourceRef() {
    if (!(params.SOURCE_REF ==~ /[0-9a-f]{40}/)) return
    sshagent(credentials: ['github-pockeo-ssh']) {
        sh "git cat-file -e '${params.SOURCE_REF}^{commit}' 2>/dev/null || git fetch --no-tags origin '${params.SOURCE_REF}'"
    }
}

def prepareCandidate(Map resolved, String slug) {
    def candidateRef = "refs/heads/fork-release/candidate-${slug}"
    node('built-in') {
        stage("${slug}: Prepare") {
            checkoutForkWorkspace()
            sh 'git clean -fd'
            fetchUpstream(resolved.target.commit)
            withCredentials([string(credentialsId: 't3code-bootstrap-source-sha', variable: 'BOOTSTRAP_SOURCE_SHA')]) {
                sh "node scripts/fork-release.ts prepare --target ${resolved.target.commit} --source ${resolved.candidateSourceSha} --candidate-ref ${candidateRef} --first-release ${resolved.firstRelease} --bootstrap-source-sha \"\$BOOTSTRAP_SOURCE_SHA\""
            }
            sh "git bundle create candidate.bundle ${candidateRef}"
            stash name: "candidate-${slug}", includes: 'candidate.bundle'
        }
    }
    return candidateRef
}

def integrationArgs(Map resolved) {
    def kind = resolved.candidateKind ?: 'integration'
    // Both lanes replay main onto their target, so main is the observed input for each.
    return "--kind ${kind} --source ${resolved.candidateSourceSha} --target ${resolved.target.commit} --observed ${resolved.observedMainSha}"
}

def isUserAbort(Throwable failure) {
    // isActualInterruption() is not sandbox-approved here. Suppress only the explicit
    // operator-stop cause; timeouts and unknown interruptions still report failures.
    return failure instanceof org.jenkinsci.plugins.workflow.steps.FlowInterruptedException && failure.message?.startsWith('Aborted by ')
}

def requestIntegrationRepair(Map resolved, String feedback = '') {
    node('built-in') {
        stage('Automatic integration repair') {
            checkoutForkWorkspace()
            def feedbackArg = ''
            if (feedback) {
                unstash feedback
                sh "node scripts/fork-integration.ts inspect ${integrationArgs(resolved)} > .fork-repair-location.json"
                def repairCheckout = readJsonScalar('.fork-repair-location.json', 'checkout')
                // A feedback attempt must be able to discover follow-on failures
                // locally instead of spending another bounded agent request.
                dir(repairCheckout) {
                    installWorkspace()
                }
                feedbackArg = '--feedback .fork-quality.log'
            }
            withCredentials([
                string(credentialsId: 't3code-jenkins-token', variable: 'T3CODE_JENKINS_TOKEN'),
                string(credentialsId: 't3code-jenkins-base-url', variable: 'T3CODE_JENKINS_BASE_URL'),
                string(credentialsId: 't3code-jenkins-project-id', variable: 'T3CODE_JENKINS_PROJECT_ID'),
                string(credentialsId: 't3code-jenkins-model-selection', variable: 'T3CODE_JENKINS_MODEL_SELECTION'),
            ]) {
                sh "node scripts/fork-integration.ts request ${integrationArgs(resolved)} ${feedbackArg}"
                try {
                    timeout(time: 35, unit: 'MINUTES') {
                        waitUntil(initialRecurrencePeriod: 5000, quiet: true) {
                            sh "node scripts/fork-integration.ts finish ${integrationArgs(resolved)} > .fork-integration.json"
                            return readJsonScalar('.fork-integration.json', 'status') != 'waiting'
                        }
                    }
                } catch (error) {
                    // A turn Jenkins stopped waiting for must not keep running into later repairs.
                    sh(returnStatus: true, script: "node scripts/fork-integration.ts stop ${integrationArgs(resolved)}")
                    throw error
                }
            }
        }
    }
}

def prepareIntegration(Map resolved, String slug) {
    def candidateRef = "refs/heads/fork-release/candidate-${slug}"
    def status
    def alreadyCurrent = false
    node('built-in') {
        checkoutForkWorkspace()
        sh 'git clean -fd'
        fetchUpstream(resolved.target.commit)
        sshagent(credentials: ['github-pockeo-ssh']) {
            sh "git fetch origin '+refs/heads/main:refs/remotes/origin/main' '+refs/heads/integration/upstream-main:refs/remotes/origin/integration/upstream-main'"
        }
        sh "node scripts/fork-integration.ts current ${integrationArgs(resolved)} > .fork-integration-current.json"
        if (resolved.candidateKind != 'stable' && readJsonScalar('.fork-integration-current.json', 'current') == 'true') {
            alreadyCurrent = true
            return
        }
        stage("${slug}: Prepare incremental merges") {
            sshagent(credentials: ['github-pockeo-ssh']) {
                sh "node scripts/fork-integration.ts prepare ${integrationArgs(resolved)} > .fork-integration.json"
            }
            status = readJsonScalar('.fork-integration.json', 'status')
        }
    }
    if (alreadyCurrent) return null
    while (status == 'needs-repair') {
        requestIntegrationRepair(resolved)
        node('built-in') {
            status = readJsonScalar('.fork-integration.json', 'status')
        }
    }
    ensureIntegrationBundle(resolved, slug, candidateRef)
    return candidateRef
}

def ensureIntegrationBundle(Map resolved, String slug, String candidateRef) {
    while (!bundleIntegration(resolved, slug, candidateRef)) {
        requestIntegrationRepair(resolved, "quality-feedback-${slug}")
    }
}

def bundleIntegration(Map resolved, String slug, String candidateRef) {
    def valid = false
    node('built-in') {
        checkoutForkWorkspace()
        def status = sh(returnStatus: true, script: "node scripts/fork-integration.ts bundle ${integrationArgs(resolved)} --output '${env.WORKSPACE}/candidate.bundle' --ref ${candidateRef} > .fork-integration.json 2> .fork-quality.log")
        valid = status == 0
        if (valid) {
            stash name: "candidate-${slug}", includes: 'candidate.bundle'
        } else {
            echo 'Candidate guard failed; returning the recorded feedback to the repair worker.'
            stash name: "quality-feedback-${slug}", includes: '.fork-quality.log'
        }
    }
    return valid
}

def withWorkflowLock(Closure body) {
    def runId = "${env.JOB_NAME}#${env.BUILD_NUMBER}"
    def acquired = false
    try {
        while (!acquired) {
            def owner
            node('built-in') {
                checkoutForkWorkspace()
                sh "mkdir -p '${env.FORK_RELEASE_STATE_DIR}'"
                sh "flock '${env.FORK_RELEASE_STATE_DIR}/workflow.guard' node scripts/fork-integration.ts lock --operation acquire --owner '${runId}' > .fork-lock.json"
                acquired = readJsonScalar('.fork-lock.json', 'acquired') == 'true'
                owner = readJsonScalar('.fork-lock.json', 'owner')
            }
            if (!acquired) {
                echo "Waiting for fork workflow owner ${owner}"
                waitForBuild runId: owner, propagate: false, propagateAbort: false
                node('built-in') {
                    sh "flock '${env.FORK_RELEASE_STATE_DIR}/workflow.guard' node scripts/fork-integration.ts lock --operation release --owner '${owner}'"
                }
            }
        }
        body()
    } finally {
        if (acquired) {
            node('built-in') {
                checkoutForkWorkspace()
                sh "flock '${env.FORK_RELEASE_STATE_DIR}/workflow.guard' node scripts/fork-integration.ts lock --operation release --owner '${runId}'"
            }
        }
    }
}

def checkAppleNotarizationAccount() {
    node('t3code-macos') {
        stage('Apple notarization account') {
            withCredentials([
                string(credentialsId: 'apple-api-issuer', variable: 'APPLE_API_ISSUER'),
                string(credentialsId: 'apple-api-key-id', variable: 'APPLE_API_KEY_ID'),
                file(credentialsId: 'apple-api-key-p8', variable: 'APPLE_API_KEY'),
            ]) {
                sh '''
                    xcrun notarytool history \
                        --key-id "$APPLE_API_KEY_ID" \
                        --key "$APPLE_API_KEY" \
                        --issuer "$APPLE_API_ISSUER" >/dev/null
                '''
            }
        }
    }
}

def diagnoseAppleNotarizationAccount() {
    def failed = false
    for (label in ['built-in', 't3code-macos']) {
        node(label) {
            stage("Notary API: ${label}") {
                checkout scm
                withEnv(["PATH=${env.HOME}/.nvm/versions/node/v24.14.0/bin:${env.PATH}"]) {
                    if (label == 't3code-macos') {
                        sh 'xcode-select -p; xcrun --find notarytool; xcrun notarytool --version'
                    }
                    withCredentials([
                        string(credentialsId: 'apple-api-issuer', variable: 'APPLE_API_ISSUER'),
                        string(credentialsId: 'apple-api-key-id', variable: 'APPLE_API_KEY_ID'),
                        file(credentialsId: 'apple-api-key-p8', variable: 'APPLE_API_KEY'),
                    ]) {
                        def status = sh(returnStatus: true, script: 'node scripts/diagnose-apple-notarization.ts')
                        if (status != 0) failed = true
                    }
                }
            }
        }
    }
    if (failed) error('Apple Notary API diagnostics failed; compare the sanitized responses from both hosts.')
}

def ensureMacBuildSpace() {
    def freeBytes = {
        sh(returnStdout: true, script: "python3 -c 'import shutil,tempfile; print(shutil.disk_usage(tempfile.gettempdir()).free)'").trim().toLong()
    }
    if (freeBytes() < 12L * 1024 * 1024 * 1024) {
        echo 'Mac build storage is low; pruning regenerable Jenkins package downloads.'
        sh 'corepack pnpm store prune'
        // pip reports a nonzero status when its cache is already empty.
        sh(returnStatus: true, script: 'python3 -m pip cache purge')
    }
    // pnpm 12 cannot reclaim the older global virtual stores left by pnpm 11 and 8.
    for (legacyVersion in ['11.10.0', '8.15.9']) {
        if (freeBytes() >= 8L * 1024 * 1024 * 1024) break
        withEnv(['COREPACK_ENABLE_AUTO_PIN=0', "LEGACY_PNPM_VERSION=${legacyVersion}"]) {
            sh(returnStatus: true, script: '''
                cd "$HOME"
                corepack "pnpm@$LEGACY_PNPM_VERSION" store prune
            ''')
        }
    }
    if (freeBytes() < 8L * 1024 * 1024 * 1024) {
        error('Mac packaging requires at least 8 GiB free after cache cleanup.')
    }
}

def buildMac(String slug, String candidateRef, String version, boolean publishRelease) {
    node('t3code-macos') {
        stage("${slug}: macOS arm64 + x64") {
            try {
                retry(count: 2, conditions: [agent(), nonresumable()]) {
                    checkoutCandidate("candidate-${slug}", candidateRef)
                    // The signing setup runs scripts/ensure-apple-developer-id-g2.py from ops.
                    overlayOps()
                    withEnv([
                        // Toolchains live in the agent account's home: nvm Node 24.14.0 and rustup.
                        "PATH=${env.HOME}/.nvm/versions/node/v24.14.0/bin:${env.HOME}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:${env.PATH}",
                        'RUSTUP_TOOLCHAIN=stable',
                        'T3CODE_DESKTOP_UPDATE_REPOSITORY=YuryYudin/t3code',
                        'T3CODE_MACOS_PASSKEYS=false',
                    ]) {
                        ensureMacBuildSpace()
                        installWorkspace()
                        sh 'rustup update stable --no-self-update'
                        sh 'rustup target add x86_64-apple-darwin'
                        def macCredentials = [
                            string(credentialsId: 't3code-clerk-publishable-key', variable: 'T3CODE_CLERK_PUBLISHABLE_KEY'),
                            string(credentialsId: 't3code-clerk-jwt-template', variable: 'T3CODE_CLERK_JWT_TEMPLATE'),
                            string(credentialsId: 't3code-clerk-cli-oauth-client-id', variable: 'T3CODE_CLERK_CLI_OAUTH_CLIENT_ID'),
                            string(credentialsId: 't3code-relay-url', variable: 'T3CODE_RELAY_URL'),
                        ]
                        if (publishRelease) {
                            sh 'python3 scripts/ensure-apple-developer-id-g2.py'
                            macCredentials += [
                                string(credentialsId: 'apple-certificate', variable: 'CSC_LINK'),
                                string(credentialsId: 'apple-certificate-password', variable: 'CSC_KEY_PASSWORD'),
                                string(credentialsId: 'apple-api-issuer', variable: 'APPLE_API_ISSUER'),
                                string(credentialsId: 'apple-api-key-id', variable: 'APPLE_API_KEY_ID'),
                                file(credentialsId: 'apple-api-key-p8', variable: 'APPLE_API_KEY'),
                            ]
                        }
                        def signingArg = publishRelease ? '--signed' : ''
                        withCredentials(macCredentials) {
                            sh """
                                corepack pnpm exec node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 --build-version ${version} --output-dir artifacts/mac-arm64 ${signingArg} --verbose
                                corepack pnpm exec node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch x64 --build-version ${version} --output-dir artifacts/mac-x64 ${signingArg} --verbose
                            """
                            if (publishRelease) {
                                sh '''
                                for dmg in artifacts/mac-arm64/*.dmg artifacts/mac-x64/*.dmg; do
                                    xcrun notarytool submit "$dmg" \
                                        --key-id "$APPLE_API_KEY_ID" \
                                        --key "$APPLE_API_KEY" \
                                        --issuer "$APPLE_API_ISSUER" \
                                        --wait \
                                        --timeout 20m
                                    xcrun stapler staple "$dmg"
                                done
                                '''
                            }
                        }
                        sh '''
                            test -f artifacts/mac-arm64/latest-mac.yml
                            test -f artifacts/mac-x64/latest-mac.yml
                            mv artifacts/mac-x64/latest-mac.yml artifacts/mac-x64/latest-mac-x64.yml
                        '''
                        if (publishRelease) {
                            sh '''
                                xcrun stapler validate artifacts/mac-arm64/*.dmg
                                xcrun stapler validate artifacts/mac-x64/*.dmg
                            '''
                        }
                        stash name: "artifacts-mac-${slug}", includes: 'artifacts/mac-arm64/*,artifacts/mac-x64/*'
                    }
                }
            } finally {
                deleteDir()
            }
        }
    }
}

def buildLinux(String slug, String candidateRef, String version) {
    node('linux') {
        stage("${slug}: Linux x64 + CLI/WSL runtime") {
            checkoutCandidate("candidate-${slug}", candidateRef)
            overlayOps()
            withEnv([
                'CC=clang-15',
                'CXX=clang++-15',
                'RUSTUP_TOOLCHAIN=stable',
                'T3CODE_DESKTOP_UPDATE_REPOSITORY=YuryYudin/t3code',
            ]) {
                installWorkspace()
                sh "node scripts/update-release-package-versions.ts ${version}"
                sh '''
                    rustup update stable --no-self-update
                    pkg-config --exists libsecret-1
                    command -v convert
                '''
                sh "corepack pnpm exec node scripts/build-desktop-artifact.ts --platform linux --target AppImage --arch x64 --build-version ${version} --output-dir artifacts/linux-x64 --verbose"
                retry(3) {
                    timeout(time: 5, unit: 'MINUTES') {
                        sh '''#!/usr/bin/env bash
                            set -euo pipefail
                            vp_home="$PWD/.vite-plus-ci"
                            curl --silent --show-error --fail-with-body --location https://vite.plus | VP_VERSION=0.3.2 VP_HOME="$vp_home" VP_SELF_SETUP_NO_MODIFY_PATH=1 bash
                            cli_node_version=$(node scripts/fork-release.ts cli-node-version)
                            PATH="$vp_home/bin:$PATH" VP_HOME="$vp_home" "$vp_home/bin/vp" env on
                            PATH="$vp_home/bin:$PATH" VP_HOME="$vp_home" VP_NODE_VERSION="$cli_node_version" "$vp_home/bin/vp" env exec node --version
                        '''
                    }
                }
                sh '''
                    vp_home="$PWD/.vite-plus-ci"
                    cli_node_version=$(node scripts/fork-release.ts cli-node-version)
                    PATH="$vp_home/bin:$PATH" VP_HOME="$vp_home" VP_NODE_VERSION="$cli_node_version" "$vp_home/bin/vp" env exec node apps/server/scripts/cli.ts build-exe --verbose
                '''
                sh """
                    mkdir -p artifacts/cli-resource-monitor/linux-x64 artifacts/wsl-runtime
                    cp native/resource-monitor/target/x86_64-unknown-linux-gnu/release/t3-resource-monitor artifacts/cli-resource-monitor/linux-x64/t3-resource-monitor
                    corepack pnpm exec node scripts/build-cli-archive.ts --platform linux --arch x64 --version ${version} --resource-monitor-dir artifacts/cli-resource-monitor --output-dir artifacts/wsl-runtime
                    corepack pnpm exec node scripts/smoke-cli-archive.ts --archive artifacts/wsl-runtime/t3-${version}-linux-x64.tar.gz --expect-version ${version}
                """
            }
            stash name: "artifacts-linux-${slug}", includes: 'artifacts/linux-x64/*,artifacts/wsl-runtime/*.tar.gz'
        }
    }
}

def runQuality(String slug, String candidateRef) {
    def passed = false
    node('linux') {
        stage("${slug}: Feature + release gates") {
            checkoutCandidate("candidate-${slug}", candidateRef)
            overlayOps()
            installWorkspace()
            sh 'git config --local status.showUntrackedFiles all; echo .fork-quality.log >> .git/info/exclude'
            try {
            passed = sh(returnStatus: true, script: '''#!/usr/bin/env bash
                set -euo pipefail
                exec > >(tee .fork-quality.log) 2>&1
                node scripts/fork-release.ts verify-bootstrap
                corepack pnpm exec vp run --filter ./scripts typecheck
                # The product branch lists the tests that guard each fork feature.
                test -f scripts/fork-gate-tests.txt
                gate_tests=$(grep -v '^[[:space:]]*#' scripts/fork-gate-tests.txt)
                corepack pnpm exec vp test run $gate_tests
                corepack pnpm exec vp test run scripts/fork-release.test.ts scripts/fork-integration.test.ts
                for project in packages/contracts packages/shared packages/client-runtime apps/server apps/web apps/mobile apps/desktop; do
                    echo "Type check: $project"
                    corepack pnpm exec vp run --filter "./$project" typecheck
                done
                test -z "$(git status --porcelain)"
            ''') == 0
            } finally {
                stash name: "quality-feedback-${slug}", includes: ".fork-quality.log", allowEmpty: true
            }
        }
    }
    return passed
}

def checkMobileNative(String slug, String candidateRef, String observed) {
    def passed = true
    node('ggnode1 || ggnode2') {
        stage("${slug}: Android native compatibility") {
            checkoutCandidate("candidate-${slug}", candidateRef)
            // Native transitives and patches can change without a mobile manifest edit.
            def changed = sh(returnStdout: true, script: "git diff --name-only ${observed} HEAD -- apps/mobile/package.json pnpm-workspace.yaml pnpm-lock.yaml patches apps/mobile/modules apps/mobile/plugins apps/mobile/app.config.ts apps/mobile/app.json apps/mobile/babel.config.js apps/mobile/metro.config.js").trim()
            if (!changed) {
                echo 'Mobile dependency and native inputs are unchanged.'
                return
            }
            withEnv(['EXPO_NO_DOTENV=1', 'EXPO_NO_GIT_STATUS=1', 'APP_VARIANT=development']) {
                installWorkspace()
                try {
                passed = sh(returnStatus: true, script: '''#!/usr/bin/env bash
                    set -euo pipefail
                    exec > >(tee .fork-quality.log) 2>&1
                    export ANDROID_HOME="$HOME/Android/Sdk"
                    test -d "$ANDROID_HOME"
                    java -version
                    cd apps/mobile
                    corepack pnpm exec expo prebuild --clean --platform android --no-install
                    cd android
                    ./gradlew :app:assembleDebug --no-daemon -PreactNativeArchitectures=arm64-v8a
                ''') == 0
                } finally {
                    stash name: "quality-feedback-${slug}", includes: '.fork-quality.log', allowEmpty: true
                }
            }
        }
    }
    return passed
}

def buildWindows(String slug, String candidateRef, String version) {
    node('pockeo-windows-1 || pockeo-windows-3') {
        stage("${slug}: Windows x64 unsigned") {
            checkoutCandidate("candidate-${slug}", candidateRef)
            unstash "artifacts-linux-${slug}"
            withEnv([
                'RUSTUP_TOOLCHAIN=stable',
                'PATH+T3CODE_PYTHON=C:\\Tools\\T3Python',
                'T3CODE_DESKTOP_UPDATE_REPOSITORY=YuryYudin/t3code',
            ]) {
                installWorkspace()
                bat 'rustup update stable --no-self-update'
                bat "corepack pnpm exec node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64 --build-version ${version} --output-dir artifacts\\windows-x64 --wsl-runtime artifacts\\wsl-runtime\\t3-${version}-linux-x64.tar.gz --verbose"
            }
            stash name: "artifacts-windows-${slug}", includes: 'artifacts/windows-x64/*'
        }
    }
}

def buildAndroid(String slug, String candidateRef, String version) {
    // SHA-256 of the t3code-android-keystore certificate; Android only accepts updates signed by it.
    def releaseCertSha256 = '5c2ddb47261f35bac585e6b1561db8fd86499288ba7c459c9ff6a09ade9937e0'
    node('ggnode1 || ggnode2') {
        stage("${slug}: Android arm64 APK") {
            try {
                checkoutCandidate("candidate-${slug}", candidateRef)
                withEnv([
                    'EXPO_NO_DOTENV=1',
                    'EXPO_NO_GIT_STATUS=1',
                    'APP_VARIANT=production',
                    'T3CODE_MOBILE_DISTRIBUTION=fork',
                    "T3CODE_MOBILE_FORK_VERSION=${version}",
                ]) {
                    installWorkspace()
                    withCredentials([
                        file(credentialsId: 't3code-android-keystore', variable: 'T3CODE_ANDROID_KEYSTORE_FILE'),
                        string(credentialsId: 't3code-android-keystore-password', variable: 'T3CODE_ANDROID_KEYSTORE_PASSWORD'),
                    ]) {
                        sh '''#!/usr/bin/env bash
                            set -euo pipefail
                            export ANDROID_HOME="$HOME/Android/Sdk"
                            test -d "$ANDROID_HOME"
                            export T3CODE_ANDROID_KEY_ALIAS=t3code-fork
                            export T3CODE_ANDROID_KEY_PASSWORD="$T3CODE_ANDROID_KEYSTORE_PASSWORD"
                            cd apps/mobile
                            corepack pnpm exec expo prebuild --clean --platform android --no-install
                            cd android
                            ./gradlew :app:assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a
                        '''
                    }
                    sh """
                        export ANDROID_HOME="\$HOME/Android/Sdk"
                        apk="apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
                        build_tools_dir=\$(ls -d \$ANDROID_HOME/build-tools/*/ | sort -V | tail -n 1)
                        # Pin the release certificate, not its DN: anyone can mint a key with the same DN,
                        # and apksigner's line labels differ between build-tools versions.
                        certs=\$("\${build_tools_dir}apksigner" verify --print-certs "\$apk")
                        if ! echo "\$certs" | grep -qi 'certificate SHA-256 digest: ${releaseCertSha256}'; then
                            echo "APK is not signed with the fork release certificate:" >&2
                            echo "\$certs" >&2
                            exit 1
                        fi
                        badging=\$("\${build_tools_dir}aapt2" dump badging "\$apk")
                        echo "\$badging" | grep -q "package: name='com.tapnetix.t3code'"
                        echo "\$badging" | grep -q "versionName='${version}'"
                        mkdir -p artifacts/android
                        cp "\$apk" "artifacts/android/T3-Code-Fork-${version}-android-arm64.apk"
                    """
                    stash name: "artifacts-android-${slug}", includes: 'artifacts/android/*'
                }
            } finally {
                deleteDir()
            }
        }
    }
}

def reportIncident(Map resolved, String failureClass, String summary) {
    node('built-in') {
        checkoutForkWorkspace(true)
        withCredentials([
            string(credentialsId: 'github-incident-token', variable: 'GITHUB_TOKEN'),
            string(credentialsId: 't3code-jenkins-token', variable: 'T3CODE_JENKINS_TOKEN'),
            string(credentialsId: 't3code-jenkins-base-url', variable: 'T3CODE_JENKINS_BASE_URL'),
            string(credentialsId: 't3code-jenkins-project-id', variable: 'T3CODE_JENKINS_PROJECT_ID'),
            string(credentialsId: 't3code-jenkins-model-selection', variable: 'T3CODE_JENKINS_MODEL_SELECTION'),
        ]) {
            writeFile file: '.fork-incident-detail.txt', text: "Upstream: ${resolved.target.commit}\nFork source: ${resolved.candidateSourceSha}\nObserved integration: ${resolved.observedIntegrationSha}\n${summary}\n"
            def detailStatus = sh(returnStatus: true, script: "node scripts/fork-integration.ts inspect ${integrationArgs(resolved)} > .fork-repair-detail.json")
            if (detailStatus == 0) writeFile file: '.fork-incident-detail.txt', text: readFile('.fork-incident-detail.txt') + readFile('.fork-repair-detail.json')
            sh "node scripts/fork-release.ts incident open --state-dir '${env.FORK_RELEASE_STATE_DIR}' --mode ${resolved.mode} --target-identity '${resolved.targetIdentity}' --failure-class ${failureClass} --title 'T3 Code fork maintenance failed' --summary '${failureClass} gate failed' --detail-file .fork-incident-detail.txt --url '${env.BUILD_URL}'"
        }
    }
}

def recoverIncidents(Map resolved) {
    // A verified release covers the official stable version and its frozen
    // canonical source, regardless of whether auto or out-of-cycle ran it.
    def releaseEvidence = resolved.candidateKind == 'stable'
        ? "--released-upstream-version ${resolved.target.version} --released-source-sha ${resolved.candidateSourceSha}"
        : ''
    node('built-in') {
        checkoutForkWorkspace(true)
        withCredentials([
            string(credentialsId: 'github-incident-token', variable: 'GITHUB_TOKEN'),
            string(credentialsId: 't3code-jenkins-token', variable: 'T3CODE_JENKINS_TOKEN'),
            string(credentialsId: 't3code-jenkins-base-url', variable: 'T3CODE_JENKINS_BASE_URL'),
            string(credentialsId: 't3code-jenkins-project-id', variable: 'T3CODE_JENKINS_PROJECT_ID'),
            string(credentialsId: 't3code-jenkins-model-selection', variable: 'T3CODE_JENKINS_MODEL_SELECTION'),
        ]) {
            sh "node scripts/fork-release.ts incident recover --state-dir '${env.FORK_RELEASE_STATE_DIR}' --target-identity '${resolved.targetIdentity}' ${releaseEvidence} --url '${env.BUILD_URL}'"
        }
    }
}

def queueIntegrationFollowup(Map resolved) {
    if (env.BRANCH_NAME != 'ops' || params.DRY_RUN || params.ACTION == 'validate-only') return
    node('built-in') {
        checkoutForkWorkspace()
        def upstreamHead = sh(returnStdout: true, script: 'git ls-remote https://github.com/pingdotgg/t3code.git refs/heads/main | cut -f1').trim()
        def mainHead
        sshagent(credentials: ['github-pockeo-ssh']) {
            mainHead = sh(returnStdout: true, script: 'git ls-remote origin refs/heads/main | cut -f1').trim()
        }
        if (upstreamHead != resolved.target.commit || mainHead != resolved.candidateSourceSha) {
            echo 'New source inputs arrived during verification; queueing one integration follow-up.'
            build job: 't3code/ops', wait: false, parameters: [
                string(name: 'ACTION', value: 'sync-upstream'),
                string(name: 'SOURCE_REF', value: ''),
                string(name: 'UPSTREAM_REF', value: ''),
                booleanParam(name: 'DRY_RUN', value: false),
            ]
        }
    }
}

def runCandidate(Map resolved, String slug, boolean publishRelease) {
    def failureClass = 'patch-replay'
    try {
        def managed = params.ACTION != 'validate-only' && !params.DRY_RUN && !resolved.firstRelease
        def incremental = managed && !publishRelease
        resolved.candidateKind = publishRelease ? 'stable' : 'integration'
        if (publishRelease) {
            failureClass = 'mac-signing'
            checkAppleNotarizationAccount()
        } else {
            echo 'Integration validates all platform builds without release signing or notarization.'
        }
        failureClass = 'patch-replay'
        def candidateRef = managed ? prepareIntegration(resolved, slug) : prepareCandidate(resolved, slug)
        if (!candidateRef) {
            echo 'Integration already contains the frozen main and upstream inputs and has verified evidence; skipping unchanged builds.'
            if (!params.DRY_RUN) recoverIncidents(resolved)
            return
        }
        def version = resolved.releaseVersion ?: "0.0.0-nightly.${env.BUILD_NUMBER}"
        failureClass = 'validation'
        def qualityPassed = false
        while (!qualityPassed) {
            qualityPassed = runQuality(slug, candidateRef)
            if (qualityPassed && managed) {
                // Main is in every candidate bundle; for nightly this asks what upstream changed since the release.
                qualityPassed = checkMobileNative(slug, candidateRef, resolved.observedMainSha)
            }
            if (!qualityPassed) {
                if (!managed) error('Candidate quality checks failed; see the gate log.')
                requestIntegrationRepair(resolved, "quality-feedback-${slug}")
                ensureIntegrationBundle(resolved, slug, candidateRef)
            }
        }
        if (managed) {
            node('built-in') {
                checkoutForkWorkspace()
                sh "node scripts/fork-integration.ts quality ${integrationArgs(resolved)}"
            }
        }
        failureClass = 'packaging'
        parallel failFast: false,
            macos: { buildMac(slug, candidateRef, version, publishRelease) },
            android: { buildAndroid(slug, candidateRef, version) },
            linuxWindows: {
                buildLinux(slug, candidateRef, version)
                buildWindows(slug, candidateRef, version)
            }
        node('built-in') {
            stage("${slug}: Assemble + verify") {
                checkoutCandidate("candidate-${slug}", candidateRef)
                overlayOps()
                unstash "artifacts-mac-${slug}"
                unstash "artifacts-linux-${slug}"
                unstash "artifacts-windows-${slug}"
                unstash "artifacts-android-${slug}"
                installWorkspace()
                sh '''
                    mkdir -p release-complete
                    for artifact in artifacts/mac-arm64/* artifacts/mac-x64/* artifacts/linux-x64/* artifacts/windows-x64/* artifacts/android/* artifacts/wsl-runtime/*.tar.gz; do
                        if [ "${artifact##*/}" != builder-debug.yml ]; then
                            cp "$artifact" release-complete/
                        fi
                    done
                    cp scripts/install.sh release-complete/install.sh
                    node scripts/merge-update-manifests.ts --platform mac release-complete/latest-mac.yml release-complete/latest-mac-x64.yml release-complete/latest-mac.yml
                    rm release-complete/latest-mac-x64.yml
                    (cd release-complete && find . -maxdepth 1 -type f ! -name SHA256SUMS.txt -print0 | sort -z | xargs -0 shasum -a 256 | sed 's#  ./#  #' > SHA256SUMS.txt)
                    cp release-complete/SHA256SUMS.txt release-complete/SHA256SUMS
                '''
                failureClass = 'manifest-verification'
                sh "node scripts/fork-release.ts verify-assets --version ${version} --assets release-complete"
                if (publishRelease) {
                    withCredentials([string(credentialsId: 'github-release-token', variable: 'GITHUB_TOKEN')]) {
                        sshagent(credentials: ['github-pockeo-ssh']) {
                            sh "node scripts/fork-release.ts release-draft --version ${version} --candidate refs/remotes/fork-candidate --assets release-complete --dry-run ${params.DRY_RUN}"
                        }
                    }
                }
                if (managed) {
                    sh "node scripts/fork-integration.ts verified ${integrationArgs(resolved)} --build '${env.BUILD_URL}'"
                }
                archiveArtifacts artifacts: 'release-complete/*', fingerprint: true
                stash name: "release-complete-${slug}", includes: 'release-complete/*'
            }
            if (params.ACTION != 'validate-only') {
                stage("${slug}: Promote") {
                    failureClass = publishRelease ? 'release-publication' : 'branch-promotion'
                    withCredentials([string(credentialsId: 'github-release-token', variable: 'GITHUB_TOKEN')]) {
                        sshagent(credentials: ['github-pockeo-ssh']) {
                            def branch = publishRelease ? 'main' : 'integration/upstream-main'
                            def observed = publishRelease ? resolved.observedMainSha : resolved.observedIntegrationSha
                            if (!observed) { observed = '0000000000000000000000000000000000000000' }
                            def tagArg = publishRelease ? "--tag ${resolved.releaseTag}" : ''
                            sh "node scripts/fork-release.ts promote --candidate refs/remotes/fork-candidate --branch ${branch} --observed-sha ${observed} ${tagArg} --dry-run ${params.DRY_RUN}"
                        }
                    }
                }
            }
        }
        if (!params.DRY_RUN && params.ACTION != 'validate-only') {
            recoverIncidents(resolved)
            if (incremental) queueIntegrationFollowup(resolved)
        }
    } catch (error) {
        if (isUserAbort(error)) throw error
        if (!params.DRY_RUN && params.ACTION != 'validate-only') {
            reportIncident(resolved, failureClass, "${slug} failed at ${failureClass}: ${error.message}")
        }
        throw error
    }
}

pipeline {
    agent none

    options {
        timestamps()
        disableConcurrentBuilds(abortPrevious: false)
        timeout(time: 6, unit: 'HOURS')
        buildDiscarder(logRotator(numToKeepStr: '30', artifactNumToKeepStr: '10'))
    }

    triggers {
        cron(env.BRANCH_NAME == 'ops' ? 'H 2 * * *' : '')
    }

    parameters {
        choice(name: 'ACTION', choices: ['auto', 'validate-only', 'out-of-cycle', 'apple-account-check', 'sync-upstream'], description: 'Scheduled tracking, read-only validation, a stable release, an Apple check, or integration-only synchronization.')
        string(name: 'UPSTREAM_REF', defaultValue: '', description: 'Exact upstream commit/tag; valid only for validate-only.')
        string(name: 'SOURCE_REF', defaultValue: '', description: 'Full fork source SHA or HEAD for out-of-cycle or sync-upstream; leave empty to use main.')
        string(name: 'EXPECTED_UPSTREAM_VERSION', defaultValue: '', description: 'For out-of-cycle releases, select this exact official stable release (for example 0.1.5); leave empty to follow latest.')
        booleanParam(name: 'DRY_RUN', defaultValue: false, description: 'Run every build and verification gate without remote mutation or incidents.')
    }

    environment {
        FORK_RELEASE_STATE_DIR = '/var/lib/jenkins/t3code-fork-release'
        FORK_REPAIR_PROJECT_ROOT = '/home/jjb/Work/OpenCode/t3code-fork-maintenance'
    }

    stages {
        stage('Resolve and execute') {
            steps {
                script {
                    if (params.ACTION == 'auto' && env.BRANCH_NAME != 'ops') {
                        echo 'Scheduled fork tracking runs only on the ops branch.'
                        return
                    }
                    // A branch scan only registers the job and its parameters; it never starts a cycle.
                    if (params.ACTION == 'auto' && currentBuild.getBuildCauses('jenkins.branch.BranchIndexingCause')) {
                        echo 'Branch indexing registered this job; scheduled and requested builds do the work.'
                        return
                    }
                    if (params.ACTION == 'apple-account-check') {
                        diagnoseAppleNotarizationAccount()
                        return
                    }
                    if (params.SOURCE_REF && !(params.ACTION in ['out-of-cycle', 'sync-upstream'])) {
                        error('SOURCE_REF is accepted only for out-of-cycle or sync-upstream.')
                    }
                    if (params.SOURCE_REF && params.SOURCE_REF != 'HEAD' && !(params.SOURCE_REF ==~ /[0-9a-f]{40}/)) {
                        error('SOURCE_REF must be HEAD or a full lowercase commit SHA.')
                    }
                    if (params.UPSTREAM_REF && (params.ACTION != 'validate-only' || !(params.UPSTREAM_REF ==~ /[0-9a-f]{40}|v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?/))) {
                        error('UPSTREAM_REF requires validate-only and a full commit SHA or a release tag such as v0.1.12.')
                    }
                    if (params.EXPECTED_UPSTREAM_VERSION && (params.ACTION != 'out-of-cycle' || !(params.EXPECTED_UPSTREAM_VERSION ==~ /[0-9]+\.[0-9]+\.[0-9]+/))) {
                        error('EXPECTED_UPSTREAM_VERSION requires out-of-cycle and an exact upstream version.')
                    }
                    node('built-in') {
                        stashOps()
                    }
                    withWorkflowLock {
                    Map nightly
                    Map stable
                    node('built-in') {
                        checkoutForkWorkspace(true)
                        fetchSourceRef()
                        fetchUpstream()
                        installWorkspace()
                        withCredentials([
                            string(credentialsId: 'github-release-token', variable: 'GITHUB_TOKEN'),
                            string(credentialsId: 't3code-bootstrap-source-sha', variable: 'BOOTSTRAP_SOURCE_SHA'),
                        ]) {
                            def validateRef = params.UPSTREAM_REF ? "--upstream-ref '${params.UPSTREAM_REF}'" : ''
                            def sourceArg = params.SOURCE_REF ? "--source ${params.SOURCE_REF}" : ''
                            def resolveAction = params.ACTION == 'sync-upstream' ? 'out-of-cycle' : params.ACTION
                            def nightlySourceArg = params.ACTION == 'sync-upstream' ? sourceArg : ''
                            sh "node scripts/fork-release.ts resolve --action ${resolveAction} --mode nightly-integration ${validateRef} ${nightlySourceArg} --bootstrap-source-sha \"\$BOOTSTRAP_SOURCE_SHA\" --dry-run ${params.DRY_RUN} > .fork-release-nightly.json"
                            nightly = readResolvedPlan('.fork-release-nightly.json')
                            if (!(params.ACTION in ['validate-only', 'sync-upstream'])) {
                                def stableMode = params.ACTION == 'out-of-cycle' ? 'out-of-cycle-release' : 'automatic-stable-release'
                                def versionArg = params.EXPECTED_UPSTREAM_VERSION ? "--upstream-version ${params.EXPECTED_UPSTREAM_VERSION}" : ''
                                sh "node scripts/fork-release.ts resolve --action ${params.ACTION} --mode ${stableMode} ${sourceArg} ${versionArg} --bootstrap-source-sha \"\$BOOTSTRAP_SOURCE_SHA\" --dry-run ${params.DRY_RUN} > .fork-release-stable.json"
                                stable = readResolvedPlan('.fork-release-stable.json')
                                if (params.EXPECTED_UPSTREAM_VERSION && stable.target.version != params.EXPECTED_UPSTREAM_VERSION) {
                                    error("Expected upstream ${params.EXPECTED_UPSTREAM_VERSION}, but resolved ${stable.target.version}; refusing to change the release base.")
                                }
                            }
                        }
                    }
                    if (params.ACTION == 'validate-only') {
                        runCandidate(nightly, 'validate-only', false)
                    } else if (params.ACTION == 'sync-upstream') {
                        runCandidate(nightly, 'nightly-integration', false)
                    } else if (params.ACTION == 'out-of-cycle') {
                        runCandidate(stable, 'out-of-cycle', true)
                    } else if (stable.firstRelease) {
                        runCandidate(stable, 'automatic-stable-release', true)
                    } else {
                        // Release the known stable target before development work can consume the build timeout.
                        if (stable.releaseRequired) {
                            catchError(buildResult: 'FAILURE', stageResult: 'FAILURE', catchInterruptions: false) {
                                runCandidate(stable, 'automatic-stable-release', true)
                            }
                        } else {
                            echo 'No new upstream stable release requires a fork release.'
                        }
                        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE', catchInterruptions: false) {
                            runCandidate(nightly, 'nightly-integration', false)
                        }
                    }
                    }
                }
            }
        }
    }
}
