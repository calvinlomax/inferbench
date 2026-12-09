const simulationCalibration = {
  version: '1.0',
  source: 'https://github.com/ggml-org/llama.cpp/discussions/4167',
  build: '8e672ef',
  reference: {weightsGiB:3.56, q8GiB:6.67, parameters:6.74, context:128, prompt:512},
  // Llama 7B Metal, one sequence. Chip, cores, GB/s, pp512 Q4, tg128 Q4, tg128 Q8.
  training: [
    ['M1',7,68,107.81,14.19,7.92], ['M1',8,68,117.96,14.15,7.91],
    ['M1 Pro',14,200,232.55,35.52,21.95], ['M1 Pro',16,200,266.25,36.41,22.34],
    ['M1 Max',24,400,400.26,54.61,37.81], ['M1 Max',32,400,530.06,61.19,40.20],
    ['M1 Ultra',48,800,772.24,74.93,55.69], ['M1 Ultra',64,800,1030.04,83.73,59.87],
    ['M2',8,100,145.91,21.70,12.18], ['M2',10,100,179.57,21.91,12.21],
    ['M2 Pro',16,200,294.24,37.87,22.70], ['M2 Pro',19,200,341.19,38.86,23.01],
    ['M2 Max',30,400,537.60,60.99,39.97], ['M2 Max',38,400,671.31,65.95,41.83],
    ['M2 Ultra',60,800,1013.81,88.64,62.14], ['M2 Ultra',76,800,1238.48,94.27,66.64],
    ['M3',10,100,186.75,21.34,12.27], ['M3 Pro',14,150,269.49,30.65,17.44],
    ['M3 Pro',18,150,341.67,30.74,17.53], ['M3 Max',30,300,567.59,56.58,34.30],
    ['M3 Max',40,400,759.70,66.31,42.75], ['M3 Ultra',60,800,1073.09,88.40,63.55],
    ['M3 Ultra',80,800,1471.24,92.14,63.93]
  ],
  heldOut: [
    ['M4',10,120,221.29,24.11,13.54], ['M4 Pro',16,273,364.06,49.64,30.54],
    ['M4 Pro',20,273,439.78,50.74,30.69], ['M4 Max',32,410,713.93,69.95,43.87],
    ['M4 Max',40,546,885.68,83.06,54.05]
  ],
  // Scenario priors, not measurements. Fraction parameters use the logit scale.
  priors: {
    unified: {bandwidth:.52, compute:.34, hostAvailable:.82, gpuAvailable:.78, thermal:.93},
    dedicated: {bandwidth:.60, compute:.42, hostAvailable:.82, gpuAvailable:.91, thermal:.95},
    cpu: {bandwidth:.44, compute:.30, hostAvailable:.82, gpuAvailable:.5, thermal:.93}
  }
};
