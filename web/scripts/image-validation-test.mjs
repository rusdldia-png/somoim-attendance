import {inspectImage,MAX_PROFILE_BYTES} from '../app/api/_image-validation.ts';

const decode=value=>Buffer.from(value,'base64');
const cases=[
  ['image/jpeg',decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==')],
  ['image/png',decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')],
  ['image/webp',decode('UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAUAmJaACdLoB+AAETAAA/u+9V/43bjDfgu/33oDeBgAAAA==')]
];
for(const [expected,bytes] of cases){if(inspectImage(bytes)!==expected)throw new Error(`${expected} 시그니처 검증 실패`)}
for(const bytes of [new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),Uint8Array.of(0x4d,0x5a,0,0),cases[0][1].subarray(0,12)])if(inspectImage(bytes)!==null)throw new Error('비이미지 또는 손상 파일을 허용했습니다.');
if(MAX_PROFILE_BYTES!==10*1024*1024)throw new Error('프로필 업로드 제한이 10MB가 아닙니다.');
console.log('프로필 이미지 검증 통과: JPEG/PNG/WebP 허용, SVG/실행파일/손상 파일 차단, 10MB 제한');
