Pod::Spec.new do |s|
  s.name           = 'CoconutWidgets'
  s.version        = '1.0.0'
  s.summary        = 'Home Screen widgets of the bento'
  s.license        = 'MIT'
  s.author         = 'Coconuts'
  s.homepage       = 'https://example.com/coconuts'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'WidgetKit'
  s.source_files   = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
