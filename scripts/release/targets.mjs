// 公開する VSIX のターゲット。ci.yml の build ジョブの matrix と同じにする（targets.test.mjs が照合する）。
export const TARGETS = Object.freeze(['linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64']);
