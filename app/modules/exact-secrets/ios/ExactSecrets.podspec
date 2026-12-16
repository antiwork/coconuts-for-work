Pod::Spec.new do |s|
  s.name           = 'ExactSecrets'
  s.version        = '1.0.0'
  s.summary        = 'Reads once what the Exact app of the same id kept'
  s.description    = 'Reads once what the Exact app of the same id kept'
  s.license        = 'MIT'
  s.author         = 'Coconuts'
  s.homepage       = 'https://example.com/coconuts'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://example.com/coconuts.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
