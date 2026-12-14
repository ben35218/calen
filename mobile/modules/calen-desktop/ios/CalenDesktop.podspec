Pod::Spec.new do |s|
  s.name           = 'CalenDesktop'
  s.version        = '1.0.0'
  s.summary        = 'Keyboard shortcuts and right-click menus for the desktop calendar'
  s.description    = 'UIKeyCommand shortcuts and a UIContextMenuInteraction view for Calen on a Mac or iPad.'
  s.author         = 'Calen'
  s.homepage       = 'https://householdcalendar.com'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
