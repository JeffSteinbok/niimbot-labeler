// Only the Web Bluetooth and vendored QR APIs used by the editor.
interface Navigator {
  readonly bluetooth?: import('./printer.js').BluetoothAdapter
}

declare function qrcode(version: number, correction: string): {
  addData(data: string): void
  make(): void
  getModuleCount(): number
  isDark(row: number, column: number): boolean
}

declare namespace qrcode {
  let stringToBytes: (data: string) => number[]
  const stringToBytesFuncs: { 'UTF-8': typeof stringToBytes }
}
